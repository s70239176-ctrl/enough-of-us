// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

import {Base} from "./utils/Base.t.sol";
import {FeeOnTransferToken} from "./utils/Mocks.sol";
import {PotFactory} from "../src/PotFactory.sol";
import {Pot} from "../src/Pot.sol";
import {SlipForwarder} from "../src/SlipForwarder.sol";

contract PotTest is Base {
    event Swept(address indexed slip, address indexed forwarder, uint256 amount, bool counted);
    event Released(address indexed payee, uint256 amount);
    event Refunded(address indexed slip, address indexed to, uint256 amount, uint256 nonce);

    Pot internal pot;
    address internal alice;
    uint256 internal aliceKey;
    address internal bob;
    uint256 internal bobKey;
    address internal carol;
    uint256 internal carolKey;

    function setUp() public override {
        super.setUp();
        pot = _createPot(25 * USDT, 1 days);
        (alice, aliceKey) = _slip("alice's slip");
        (bob, bobKey) = _slip("bob's slip");
        (carol, carolKey) = _slip("carol's slip");
    }

    // ------------------------------------------------------------------ sweep

    function test_sweep_creditsTheSlipAndDeploysItsForwarder() public {
        address forwarder = pot.forwarderOf(alice);
        assertEq(forwarder.code.length, 0, "forwarder needs no code to receive USDT");
        _deliver(pot, alice, 5 * USDT);

        vm.expectEmit(true, true, false, true, address(pot));
        emit Swept(alice, forwarder, 5 * USDT, true);
        vm.prank(relayer);
        (uint256 amount, bool counted) = pot.sweep(alice);

        assertEq(amount, 5 * USDT);
        assertTrue(counted);
        assertGt(forwarder.code.length, 0);
        assertEq(SlipForwarder(forwarder).pot(), address(pot));
        assertEq(pot.credited(alice), 5 * USDT);
        assertEq(pot.raised(), 5 * USDT);
        assertEq(pot.contributionCount(), 1);
        assertEq(usdt.balanceOf(address(pot)), 5 * USDT);
        assertEq(usdt.balanceOf(forwarder), 0);
    }

    function test_sweep_sameSlipCanReceiveAgain() public {
        _contribute(pot, alice, 5 * USDT);
        _contribute(pot, alice, 10 * USDT);
        assertEq(pot.credited(alice), 15 * USDT);
        assertEq(pot.contributionCount(), 2);
    }

    function test_sweep_revertsWhenNothingArrived() public {
        vm.expectRevert(Pot.NothingToSweep.selector);
        pot.sweep(alice);
        _contribute(pot, alice, 5 * USDT);
        vm.expectRevert(Pot.NothingToSweep.selector);
        pot.sweep(alice);
    }

    function test_sweep_rejectsZeroSlip() public {
        vm.expectRevert(Pot.ZeroAddress.selector);
        pot.sweep(address(0));
    }

    function test_sweep_afterDeadlineIsLateAndRefundable() public {
        vm.warp(pot.deadline());
        bool counted = _contribute(pot, alice, 5 * USDT);
        assertFalse(counted);
        assertEq(pot.raised(), 0);
        assertEq(pot.late(alice), 5 * USDT);
        assertEq(pot.lateOutstanding(), 5 * USDT);
        assertEq(pot.refundable(alice), 5 * USDT);
    }

    function test_sweep_afterGoalMetIsLate_soThePotStopsTakingMoney() public {
        _contribute(pot, alice, 20 * USDT);
        assertTrue(_contribute(pot, bob, 10 * USDT), "the contribution that crosses the goal counts in full");
        assertEq(uint8(pot.status()), uint8(Pot.Status.GoalMet));
        assertFalse(_contribute(pot, carol, 5 * USDT));
        assertEq(pot.raised(), 30 * USDT);
        assertEq(pot.late(carol), 5 * USDT);
        assertEq(pot.refundable(carol), 5 * USDT);
        assertEq(pot.refundable(bob), 0, "counted money of a successful pot is not refundable");
    }

    function test_sweep_creditsOnlyWhatThePotReceives() public {
        FeeOnTransferToken feeToken = new FeeOnTransferToken();
        PotFactory feeFactory = new PotFactory(IERC20(address(feeToken)), MIN_GOAL, MAX_GOAL);
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payeeKey, feeFactory.createPotDigest(p));
        Pot feePot = Pot(feeFactory.createPot(p, abi.encodePacked(r, s, v)));

        feeToken.mint(feePot.forwarderOf(alice), 10 * USDT);
        (uint256 amount,) = feePot.sweep(alice);
        assertEq(amount, 9.9e18, "1% fee taken on the forwarder -> pot hop");
        assertEq(feePot.credited(alice), feeToken.balanceOf(address(feePot)));
    }

    // ------------------------------------------------------------------ release

    function test_release_paysThePayeeOnly_andAnyoneCanTriggerIt() public {
        _contribute(pot, alice, 10 * USDT);
        _contribute(pot, bob, 10 * USDT);
        _contribute(pot, carol, 5 * USDT);
        assertEq(uint8(pot.status()), uint8(Pot.Status.GoalMet));

        vm.expectEmit(true, false, false, true, address(pot));
        emit Released(payee, 25 * USDT);
        vm.prank(makeAddr("a stranger"));
        uint256 paid = pot.release();

        assertEq(paid, 25 * USDT);
        assertEq(usdt.balanceOf(payee), 25 * USDT);
        assertEq(usdt.balanceOf(address(pot)), 0);
        assertEq(uint8(pot.status()), uint8(Pot.Status.Released));
    }

    function test_release_revertsBeforeTheGoalAndAfterRelease() public {
        _contribute(pot, alice, 20 * USDT);
        vm.expectRevert(Pot.GoalNotMet.selector);
        pot.release();
        vm.warp(pot.deadline() + 1);
        vm.expectRevert(Pot.GoalNotMet.selector);
        pot.release();
    }

    function test_release_onlyOnce() public {
        _contribute(pot, alice, 25 * USDT);
        pot.release();
        vm.expectRevert(Pot.AlreadyReleased.selector);
        pot.release();
    }

    function test_release_stillPossibleAfterTheDeadlineIfTheGoalWasMet() public {
        _contribute(pot, alice, 25 * USDT);
        vm.warp(pot.deadline() + 30 days);
        assertEq(uint8(pot.status()), uint8(Pot.Status.GoalMet));
        pot.release();
        assertEq(usdt.balanceOf(payee), 25 * USDT);
    }

    function test_release_neverPaysOutLateMoney() public {
        _contribute(pot, alice, 25 * USDT);
        pot.release();
        _contribute(pot, bob, 5 * USDT); // arrives after release
        assertEq(usdt.balanceOf(payee), 25 * USDT);
        assertEq(pot.refundable(bob), 5 * USDT);
        _refund(pot, bobKey, oneClickDeposit);
        assertEq(usdt.balanceOf(oneClickDeposit), 5 * USDT);
    }

    // ------------------------------------------------------------------ refund

    function test_refund_everyoneGetsTheirMoneyBackWhenTheGoalIsMissed() public {
        _contribute(pot, alice, 10 * USDT);
        _contribute(pot, bob, 5 * USDT);
        vm.warp(pot.deadline());
        assertEq(uint8(pot.status()), uint8(Pot.Status.Failed));

        address aliceDest = makeAddr("alice's 1click deposit");
        address bobDest = makeAddr("bob's 1click deposit");

        vm.expectEmit(true, true, false, true, address(pot));
        emit Refunded(alice, aliceDest, 10 * USDT, 0);
        _refund(pot, aliceKey, aliceDest);
        _refund(pot, bobKey, bobDest);

        assertEq(usdt.balanceOf(aliceDest), 10 * USDT);
        assertEq(usdt.balanceOf(bobDest), 5 * USDT);
        assertEq(usdt.balanceOf(address(pot)), 0);
        assertEq(pot.refundedTotal(), 15 * USDT);
        assertEq(pot.raised(), 15 * USDT, "raised is history; it never decreases");
        assertEq(pot.refundable(alice), 0);
        assertEq(pot.nonces(alice), 1);
    }

    function test_refund_notWhileThePotIsOpen() public {
        _contribute(pot, alice, 10 * USDT);
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        vm.expectRevert(Pot.NothingToRefund.selector);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);
    }

    function test_refund_rejectsAnotherKeysSignature() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, bobKey, oneClickDeposit, 10 * USDT, expiry);
        vm.expectRevert(Pot.InvalidSignature.selector);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);
    }

    function test_refund_relayerCannotRedirectTheMoney() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        vm.prank(relayer);
        vm.expectRevert(Pot.InvalidSignature.selector);
        pot.refund(alice, relayer, 10 * USDT, expiry, sig);
    }

    function test_refund_neverMoreThanTheSlipIsOwed() public {
        _contribute(pot, alice, 10 * USDT);
        _contribute(pot, bob, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT + 1, expiry);
        vm.expectRevert(abi.encodeWithSelector(Pot.AmountExceedsRefundable.selector, 10 * USDT));
        pot.refund(alice, oneClickDeposit, 10 * USDT + 1, expiry, sig);

        sig = _signRefund(pot, aliceKey, oneClickDeposit, 0, expiry);
        vm.expectRevert(Pot.NothingToRefund.selector);
        pot.refund(alice, oneClickDeposit, 0, expiry, sig);
    }

    /// Slip addresses are public, so anyone can send one a speck of USDT between its owner signing and the refund
    /// landing. The signed refund must still go through, in full.
    function test_refund_dustCannotBlockASignedRefund() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);

        _contribute(pot, alice, 1); // the attacker's dust, swept in first
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);

        assertEq(usdt.balanceOf(oneClickDeposit), 10 * USDT);
        assertEq(pot.refundable(alice), 1, "only the dust is left, and it is still the slip's");
        assertEq(usdt.balanceOf(address(pot)), 1);
        vm.expectRevert(Pot.InvalidSignature.selector);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);
    }

    /// After a release, a slip with counted money and late money can only ever take the late part.
    function test_refund_partialsNeverReachThePayeesMoney() public {
        _contribute(pot, alice, 25 * USDT);
        _contribute(pot, alice, 5 * USDT); // the goal is met, so this is late
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 2 * USDT, expiry);
        pot.refund(alice, oneClickDeposit, 2 * USDT, expiry, sig);
        assertEq(pot.refundable(alice), 3 * USDT);
        assertEq(pot.lateOutstanding(), 3 * USDT);

        sig = _signRefund(pot, aliceKey, oneClickDeposit, 4 * USDT, expiry);
        vm.expectRevert(abi.encodeWithSelector(Pot.AmountExceedsRefundable.selector, 3 * USDT));
        pot.refund(alice, oneClickDeposit, 4 * USDT, expiry, sig);

        assertEq(pot.release(), 25 * USDT, "the payee's money was never touched");
    }

    function test_refund_expiredSignatureIsVoid() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        vm.warp(expiry + 1);
        vm.expectRevert(Pot.SignatureExpired.selector);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);
    }

    function test_refund_signatureWorksInItsLastSecond() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        vm.warp(expiry);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);
        assertEq(usdt.balanceOf(oneClickDeposit), 10 * USDT);
    }

    function test_refund_signatureCannotBeReplayed_evenAfterMoneyReturns() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);

        // The swap back fails and 1Click returns the USDT to alice's forwarder (her refundTo address).
        _contribute(pot, alice, 10 * USDT);
        assertEq(pot.refundable(alice), 10 * USDT);

        // The old signature is dead (nonce moved on), so a relayer can't resend to the stale deposit address.
        vm.expectRevert(Pot.InvalidSignature.selector);
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, sig);

        // A fresh signature to a fresh deposit address works.
        address freshDeposit = makeAddr("fresh 1click deposit");
        _refund(pot, aliceKey, freshDeposit);
        assertEq(usdt.balanceOf(freshDeposit), 10 * USDT);
        assertEq(pot.nonces(alice), 2);
    }

    function test_refund_signatureForOnePotIsUselessOnAnother() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.salt = bytes32(uint256(7));
        Pot other = Pot(factory.createPot(p, _signCreate(payeeKey, p)));
        _contribute(pot, alice, 10 * USDT);
        _contribute(other, alice, 10 * USDT);
        vm.warp(pot.deadline());

        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sigForPot = _signRefund(pot, aliceKey, oneClickDeposit, 10 * USDT, expiry);
        vm.expectRevert(Pot.InvalidSignature.selector);
        other.refund(alice, oneClickDeposit, 10 * USDT, expiry, sigForPot);
    }

    function test_refund_rejectsZeroDestinationAndMalformedSignatures() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        vm.expectRevert(Pot.ZeroAddress.selector);
        pot.refund(alice, address(0), 10 * USDT, expiry, "");
        vm.expectRevert(abi.encodeWithSelector(ECDSA.ECDSAInvalidSignatureLength.selector, 3));
        pot.refund(alice, oneClickDeposit, 10 * USDT, expiry, hex"010203");
    }

    function test_refund_lateMoneyInAReleasedPot_doesNotTouchCountedMoney() public {
        _contribute(pot, alice, 25 * USDT);
        pot.release();
        _contribute(pot, alice, 5 * USDT); // same slip, arrives late
        assertEq(pot.refundable(alice), 5 * USDT);
        _refund(pot, aliceKey, oneClickDeposit);
        assertEq(pot.credited(alice), 25 * USDT, "the counted part stays recorded");
        assertEq(pot.lateOutstanding(), 0);
        assertEq(usdt.balanceOf(address(pot)), 0);
    }

    function test_refund_failedPotRefundsCountedAndLateTogether() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(pot.deadline());
        _contribute(pot, alice, 5 * USDT); // late
        assertEq(pot.refundable(alice), 15 * USDT);
        _refund(pot, aliceKey, oneClickDeposit);
        assertEq(pot.credited(alice), 0);
        assertEq(pot.late(alice), 0);
        assertEq(usdt.balanceOf(oneClickDeposit), 15 * USDT);
    }

    // ------------------------------------------------------------------ views

    function test_status_lifecycle() public {
        assertEq(uint8(pot.status()), uint8(Pot.Status.Open));
        vm.warp(pot.deadline() - 1);
        assertEq(uint8(pot.status()), uint8(Pot.Status.Open));
        vm.warp(pot.deadline());
        assertEq(uint8(pot.status()), uint8(Pot.Status.Failed));
    }

    function test_summary_matchesState() public {
        _contribute(pot, alice, 10 * USDT);
        Pot.Summary memory s = pot.summary();
        assertEq(s.token, address(usdt));
        assertEq(s.payee, payee);
        assertEq(s.goal, 25 * USDT);
        assertEq(s.deadline, pot.deadline());
        assertEq(s.createdAt, pot.createdAt());
        assertEq(s.title, "Legal defence pot");
        assertEq(s.details, pot.details());
        assertEq(s.ledgerLength, 1);
        assertEq(uint8(s.status), uint8(Pot.Status.Open));
        assertEq(s.raised, 10 * USDT);
        assertEq(s.contributionCount, 1);
        assertEq(s.balance, 10 * USDT);
    }

    function test_ledger_recordsEveryMovementWithoutNames() public {
        _contribute(pot, alice, 10 * USDT);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        _contribute(pot, bob, 5 * USDT);
        vm.warp(pot.deadline());
        _contribute(pot, carol, 2 * USDT); // late
        _refund(pot, aliceKey, oneClickDeposit);

        Pot.LedgerEntry[] memory entries = pot.ledger(0, 10);
        assertEq(entries.length, 4);
        assertEq(pot.ledgerLength(), 4);
        assertEq(uint8(entries[0].kind), uint8(Pot.EntryKind.Contribution));
        assertEq(entries[0].amount, 10 * USDT);
        assertEq(entries[0].time, pot.createdAt());
        assertEq(uint8(entries[1].kind), uint8(Pot.EntryKind.Contribution));
        assertEq(entries[1].time, pot.createdAt() + 1 hours);
        assertEq(uint8(entries[2].kind), uint8(Pot.EntryKind.LateArrival));
        assertEq(entries[2].amount, 2 * USDT);
        assertEq(uint8(entries[3].kind), uint8(Pot.EntryKind.Refund));
        assertEq(entries[3].amount, 10 * USDT);
        assertEq(entries[3].time, pot.deadline());
    }

    function test_ledger_recordsRelease_andPaginates() public {
        _contribute(pot, alice, 10 * USDT);
        _contribute(pot, bob, 15 * USDT);
        pot.release();
        Pot.LedgerEntry[] memory tail = pot.ledger(1, 10);
        assertEq(tail.length, 2);
        assertEq(uint8(tail[1].kind), uint8(Pot.EntryKind.Release));
        assertEq(tail[1].amount, 25 * USDT);
        assertEq(pot.ledger(3, 10).length, 0);
        assertEq(pot.ledger(0, 1).length, 1);
    }

    function test_forwarderOf_isDistinctPerSlipAndPerPot() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.salt = bytes32(uint256(3));
        Pot other = Pot(factory.createPot(p, _signCreate(payeeKey, p)));
        assertTrue(pot.forwarderOf(alice) != pot.forwarderOf(bob));
        assertTrue(pot.forwarderOf(alice) != other.forwarderOf(alice));
    }

    function test_eip712Domain_isThePotItself() public view {
        (, string memory name, string memory version, uint256 chainId, address verifyingContract,,) =
            pot.eip712Domain();
        assertEq(name, "Enough of Us");
        assertEq(version, "1");
        assertEq(chainId, block.chainid);
        assertEq(verifyingContract, address(pot));
    }

    // ------------------------------------------------------------------ fuzz

    /// Any mix of on-time and late contributions, either ending: every unit is paid out exactly once.
    function testFuzz_moneyIsNeverCreatedOrLost(uint8 n, uint256 seed, bool reachGoal) public {
        n = uint8(bound(n, 1, 12));
        uint256[] memory keys = new uint256[](n);
        uint256 total;
        for (uint256 i = 0; i < n; ++i) {
            keys[i] = uint256(keccak256(abi.encode(seed, i))) % (type(uint128).max - 1) + 1;
            uint256 amount = bound(uint256(keccak256(abi.encode(seed, i, "amt"))), 1, 30 * USDT);
            if (!reachGoal && pot.raised() + amount >= pot.goal()) amount = 1; // keep it short of the goal
            if (i == n / 2 && uint256(keccak256(abi.encode(seed))) % 2 == 0) vm.warp(pot.deadline()); // some late
            _contribute(pot, vm.addr(keys[i]), amount);
            total += amount;
        }
        vm.warp(pot.deadline() + 1);
        if (pot.status() == Pot.Status.GoalMet) pot.release();

        uint256 refunded;
        for (uint256 i = 0; i < n; ++i) {
            address slip = vm.addr(keys[i]);
            if (pot.refundable(slip) > 0) refunded += _refund(pot, keys[i], oneClickDeposit);
        }
        assertEq(usdt.balanceOf(payee) + refunded, total, "everything delivered ends up somewhere, once");
        assertEq(usdt.balanceOf(address(pot)), 0, "nothing stuck");
    }
}
