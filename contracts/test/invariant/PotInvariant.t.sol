// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PotFactory} from "../../src/PotFactory.sol";
import {Pot} from "../../src/Pot.sol";
import {MockUSDT} from "../utils/Mocks.sol";

/// @dev Drives one pot through random contributions, time jumps, releases and refunds, tracking what should be
///      true in ghost variables.
contract PotHandler is Test {
    Pot public immutable pot;
    MockUSDT public immutable usdt;
    address public immutable payee;
    address public immutable refundSink = address(0x5111C);

    uint256[] internal slipKeys;
    uint256 public ghostDelivered;
    uint256 public ghostRefunded;

    constructor(Pot pot_, MockUSDT usdt_) {
        pot = pot_;
        usdt = usdt_;
        payee = pot_.payee();
        for (uint256 i = 1; i <= 6; ++i) slipKeys.push(uint256(keccak256(abi.encode("slip", i))) >> 8);
    }

    function contribute(uint256 who, uint256 amount) external {
        address slip = vm.addr(slipKeys[who % slipKeys.length]);
        amount = bound(amount, 1, 40e18);
        usdt.mint(pot.forwarderOf(slip), amount);
        ghostDelivered += amount;
        pot.sweep(slip);
    }

    function warp(uint256 secondsAhead) external {
        vm.warp(vm.getBlockTimestamp() + bound(secondsAhead, 1, 12 hours));
    }

    function release() external {
        if (pot.status() != Pot.Status.GoalMet) return;
        pot.release();
    }

    function refund(uint256 who, uint256 amount) external {
        uint256 key = slipKeys[who % slipKeys.length];
        address slip = vm.addr(key);
        uint256 owed = pot.refundable(slip);
        if (owed == 0) return;
        amount = amount % 2 == 0 ? owed : bound(amount, 1, owed); // half in full, half partial
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes32 digest = pot.refundDigest(slip, refundSink, amount, pot.nonces(slip), expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        pot.refund(slip, refundSink, amount, expiry, abi.encodePacked(r, s, v));
        ghostRefunded += amount;
    }

    function slipCount() external view returns (uint256) {
        return slipKeys.length;
    }

    function slipAt(uint256 i) external view returns (address) {
        return vm.addr(slipKeys[i]);
    }
}

contract PotInvariantTest is Test {
    MockUSDT internal usdt;
    Pot internal pot;
    PotHandler internal handler;
    uint256 internal payeeKey = 0xA11CE;

    function setUp() public {
        vm.warp(1_766_000_000);
        usdt = new MockUSDT();
        PotFactory factory = new PotFactory(IERC20(address(usdt)), 1e18, 100e18);
        PotFactory.PotParams memory p = PotFactory.PotParams({
            payee: vm.addr(payeeKey),
            goal: 60e18,
            deadline: uint64(vm.getBlockTimestamp() + 2 days),
            salt: bytes32(0),
            title: "Invariant pot",
            details: ""
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payeeKey, factory.createPotDigest(p));
        pot = Pot(factory.createPot(p, abi.encodePacked(r, s, v)));
        handler = new PotHandler(pot, usdt);
        targetContract(address(handler));
    }

    /// Every unit delivered is in exactly one place: the pot, the payee, or a refund.
    function invariant_conservation() public view {
        assertEq(
            usdt.balanceOf(address(pot)) + usdt.balanceOf(pot.payee()) + handler.ghostRefunded(),
            handler.ghostDelivered()
        );
        assertEq(handler.ghostRefunded(), pot.refundedTotal());
    }

    /// The pot always holds at least what it still owes.
    function invariant_solvent() public view {
        uint256 owed = pot.lateOutstanding();
        if (!pot.released()) {
            uint256 counted;
            for (uint256 i = 0; i < handler.slipCount(); ++i) counted += pot.credited(handler.slipAt(i));
            owed += counted;
        }
        assertGe(usdt.balanceOf(address(pot)), owed);
    }

    /// The payee receives either nothing or exactly what was raised, and only if the goal was met.
    function invariant_payeeGetsAllOrNothing() public view {
        uint256 paid = usdt.balanceOf(pot.payee());
        if (pot.released()) {
            assertEq(paid, pot.raised());
            assertGe(pot.raised(), pot.goal());
        } else {
            assertEq(paid, 0);
        }
    }

    /// The public ledger adds up to the same totals as the pot's accounting.
    function invariant_ledgerMatchesAccounting() public view {
        Pot.LedgerEntry[] memory entries = pot.ledger(0, type(uint256).max);
        uint256 counted;
        uint256 lateIn;
        uint256 refunded;
        uint256 releasedAmount;
        uint256 contributions;
        for (uint256 i = 0; i < entries.length; ++i) {
            if (entries[i].kind == Pot.EntryKind.Contribution) {
                counted += entries[i].amount;
                ++contributions;
            } else if (entries[i].kind == Pot.EntryKind.LateArrival) {
                lateIn += entries[i].amount;
            } else if (entries[i].kind == Pot.EntryKind.Refund) {
                refunded += entries[i].amount;
            } else {
                releasedAmount += entries[i].amount;
            }
        }
        assertEq(counted, pot.raised());
        assertEq(contributions, pot.contributionCount());
        assertEq(counted + lateIn, handler.ghostDelivered());
        assertEq(refunded, pot.refundedTotal());
        assertEq(releasedAmount, pot.released() ? pot.raised() : 0);
    }

    /// A pot that failed can never be released; a released pot never refunds counted money.
    function invariant_outcomesAreExclusive() public view {
        if (pot.released()) assertGe(pot.raised(), pot.goal());
        if (pot.status() == Pot.Status.Failed) assertLt(pot.raised(), pot.goal());
    }
}
