// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PotFactory} from "../../src/PotFactory.sol";
import {Pot} from "../../src/Pot.sol";
import {MockUSDT} from "../utils/Mocks.sol";

/// @dev Two pots with the same payee and the same slips, and a caller who mixes honest use with attacks. Every
///      attack must revert: `breaches` counts the ones that didn't.
contract Adversary is Test {
    uint256 internal constant SLIPS = 4;
    address internal constant THIEF = address(0xBAD);
    address internal constant SINK = address(0x5111C);

    MockUSDT public immutable usdt;
    Pot[2] public pots;
    uint256[SLIPS] internal keys;

    uint256 public breaches;
    uint256 public minted;
    uint256 public attacks;
    /// What each slip has put into each pot, taken out of it, and what was given to the pot directly.
    mapping(uint256 pot => mapping(uint256 slip => uint256)) public paidIn;
    mapping(uint256 pot => mapping(uint256 slip => uint256)) public takenOut;
    mapping(uint256 pot => uint256) public donated;

    constructor(Pot a, Pot b, MockUSDT usdt_) {
        pots[0] = a;
        pots[1] = b;
        usdt = usdt_;
        for (uint256 i = 0; i < SLIPS; ++i) keys[i] = uint256(keccak256(abi.encode("adversary", i))) >> 8;
    }

    // ----- honest use -----

    function contribute(uint256 p, uint256 who, uint256 amount) external {
        (p, who) = (p % 2, who % SLIPS);
        amount = bound(amount, 1, 30e18);
        address slip = vm.addr(keys[who]);
        usdt.mint(pots[p].forwarderOf(slip), amount);
        minted += amount;
        pots[p].sweep(slip);
        paidIn[p][who] += amount;
    }

    function refund(uint256 p, uint256 who, uint256 amount, uint256 destination) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        if (pots[p].refundable(slip) == 0) return;
        amount = bound(amount, 1, pots[p].refundable(slip));
        // Sometimes the money goes straight back to a forwarder, as it does when a refund swap fails.
        bool back = destination % 3 == 0;
        _refund(p, who, back ? pots[p].forwarderOf(slip) : SINK, amount);
        if (back) {
            pots[p].sweep(slip);
            paidIn[p][who] += amount;
        }
    }

    function release(uint256 p) external {
        p = p % 2;
        if (pots[p].status() == Pot.Status.GoalMet) pots[p].release();
    }

    function warp(uint256 ahead) external {
        vm.warp(vm.getBlockTimestamp() + bound(ahead, 1, 10 hours));
    }

    // ----- attacks -----

    /// Money sent to the pot itself belongs to no slip: it must not move the goal or anyone's balance.
    function donate(uint256 p, uint256 amount) external {
        p = p % 2;
        amount = bound(amount, 1, 200e18);
        uint256 raised = pots[p].raised();
        usdt.mint(address(pots[p]), amount);
        minted += amount;
        donated[p] += amount;
        if (pots[p].raised() != raised) ++breaches;
    }

    function redirectRefund(uint256 p, uint256 who, uint256 amount) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        amount = bound(amount, 1, pots[p].refundable(slip) + 1);
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _sign(p, who, SINK, amount, pots[p].nonces(slip), expiry);
        _mustFail(p, abi.encodeCall(Pot.refund, (slip, THIEF, amount, expiry, signature)));
    }

    function replayOnTheOtherPot(uint256 p, uint256 who, uint256 amount) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        uint256 other = 1 - p;
        amount = bound(amount, 1, pots[other].refundable(slip) + 1);
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _sign(p, who, SINK, amount, pots[other].nonces(slip), expiry);
        _mustFail(other, abi.encodeCall(Pot.refund, (slip, SINK, amount, expiry, signature)));
    }

    function reuseANonce(uint256 p, uint256 who, uint256 amount) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        uint256 nonce = pots[p].nonces(slip);
        if (nonce == 0) return;
        amount = bound(amount, 1, pots[p].refundable(slip) + 1);
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _sign(p, who, SINK, amount, nonce - 1, expiry);
        _mustFail(p, abi.encodeCall(Pot.refund, (slip, SINK, amount, expiry, signature)));
    }

    function takeMoreThanOwed(uint256 p, uint256 who, uint256 extra) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        uint256 amount = pots[p].refundable(slip) + bound(extra, 1, 500e18);
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _sign(p, who, SINK, amount, pots[p].nonces(slip), expiry);
        _mustFail(p, abi.encodeCall(Pot.refund, (slip, SINK, amount, expiry, signature)));
    }

    function useAnExpiredSignature(uint256 p, uint256 who) external {
        (p, who) = (p % 2, who % SLIPS);
        address slip = vm.addr(keys[who]);
        uint256 expiry = vm.getBlockTimestamp() - 1;
        bytes memory signature = _sign(p, who, SINK, 1, pots[p].nonces(slip), expiry);
        _mustFail(p, abi.encodeCall(Pot.refund, (slip, SINK, 1, expiry, signature)));
    }

    function releaseTooEarlyOrTwice(uint256 p) external {
        p = p % 2;
        if (pots[p].status() == Pot.Status.GoalMet) return;
        _mustFail(p, abi.encodeCall(Pot.release, ()));
    }

    function takeOverTheTerms(uint256 p) external {
        p = p % 2;
        _mustFail(
            p, abi.encodeCall(Pot.initialize, (IERC20(address(usdt)), THIEF, 1, type(uint64).max, "mine", ""))
        );
    }

    // ----- helpers -----

    function _refund(uint256 p, uint256 who, address to, uint256 amount) private {
        address slip = vm.addr(keys[who]);
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _sign(p, who, to, amount, pots[p].nonces(slip), expiry);
        pots[p].refund(slip, to, amount, expiry, signature);
        takenOut[p][who] += amount;
    }

    function _mustFail(uint256 p, bytes memory data) private {
        ++attacks;
        vm.prank(THIEF);
        (bool ok,) = address(pots[p]).call(data);
        if (ok) ++breaches;
    }

    function _sign(uint256 p, uint256 who, address to, uint256 amount, uint256 nonce, uint256 expiry)
        private
        view
        returns (bytes memory)
    {
        bytes32 digest = pots[p].refundDigest(vm.addr(keys[who]), to, amount, nonce, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(keys[who], digest);
        return abi.encodePacked(r, s, v);
    }

    function slipCount() external pure returns (uint256) {
        return SLIPS;
    }

    function slipAt(uint256 i) external view returns (address) {
        return vm.addr(keys[i]);
    }

    function thief() external pure returns (address) {
        return THIEF;
    }

    function sink() external pure returns (address) {
        return SINK;
    }
}

contract AdversaryInvariantTest is Test {
    MockUSDT internal usdt;
    Pot[2] internal pots;
    Adversary internal adversary;
    address internal payee;

    function setUp() public {
        vm.warp(1_766_000_000);
        usdt = new MockUSDT();
        PotFactory factory = new PotFactory(IERC20(address(usdt)), 1e18, 100e18);
        uint256 payeeKey = 0xA11CE;
        payee = vm.addr(payeeKey);
        for (uint256 i = 0; i < 2; ++i) {
            PotFactory.PotParams memory p = PotFactory.PotParams({
                payee: payee,
                goal: i == 0 ? 60e18 : 100e18,
                deadline: uint64(vm.getBlockTimestamp() + 1 days),
                salt: bytes32(i),
                title: "Adversary pot",
                details: ""
            });
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(payeeKey, factory.createPotDigest(p));
            pots[i] = Pot(factory.createPot(p, abi.encodePacked(r, s, v)));
        }
        adversary = new Adversary(pots[0], pots[1], usdt);
        targetContract(address(adversary));
    }

    /// No attack ever succeeds, and the attacker never ends up with money.
    function invariant_everyAttackFails() public view {
        assertEq(adversary.breaches(), 0);
        assertEq(usdt.balanceOf(adversary.thief()), 0);
    }

    /// Each slip is owed exactly what it put in less what it took out, whatever anyone else did. Once a goal is
    /// met, only its late money is still its own.
    function invariant_eachSlipIsOwedItsOwnMoney() public view {
        for (uint256 p = 0; p < 2; ++p) {
            uint256 counted;
            for (uint256 i = 0; i < adversary.slipCount(); ++i) {
                address slip = adversary.slipAt(i);
                uint256 credited = pots[p].credited(slip);
                assertEq(credited + pots[p].late(slip), adversary.paidIn(p, i) - adversary.takenOut(p, i));
                counted += credited;
            }
            if (pots[p].raised() >= pots[p].goal()) assertEq(counted, pots[p].raised());
        }
    }

    /// Both pots can always pay everything they owe, and the payee has exactly the released totals.
    function invariant_solventAndPaidExactly() public view {
        uint256 released;
        uint256 held;
        for (uint256 p = 0; p < 2; ++p) {
            uint256 owed;
            for (uint256 i = 0; i < adversary.slipCount(); ++i) {
                owed += pots[p].late(adversary.slipAt(i));
                if (!pots[p].released()) owed += pots[p].credited(adversary.slipAt(i));
            }
            assertEq(usdt.balanceOf(address(pots[p])), owed + adversary.donated(p));
            if (pots[p].released()) released += pots[p].raised();
            held += usdt.balanceOf(address(pots[p]));
        }
        assertEq(usdt.balanceOf(payee), released);
        assertEq(held + released + usdt.balanceOf(adversary.sink()), adversary.minted());
    }
}
