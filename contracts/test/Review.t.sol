// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {PotFactory} from "../src/PotFactory.sol";
import {Pot} from "../src/Pot.sol";
import {Base} from "./utils/Base.t.sol";

/// @dev A token that calls an observer in the middle of every transfer. USDT on BNB Chain does not do this.
contract HookToken is ERC20 {
    address public observer;

    constructor() ERC20("Hook", "HOOK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setObserver(address observer_) external {
        observer = observer_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (observer != address(0) && from != address(0)) Reentrant(observer).onTransfer();
    }
}

/// @dev Tries to sweep another slip's money while the pot is in the middle of something else.
contract Reentrant {
    Pot internal immutable pot;
    address internal immutable slip;
    uint256 public tries;
    uint256 public successes;

    constructor(Pot pot_, address slip_) {
        pot = pot_;
        slip = slip_;
    }

    function onTransfer() external {
        if (tries > 3) return;
        ++tries;
        try pot.sweep(slip) {
            ++successes;
        } catch {}
    }
}

/// @notice What our own review of 31 Dec 2026 checked beyond the other tests (docs/REVIEW.md). The `limit` tests
///         assert behaviour contributors should know about; they are facts about the design, not protections.
contract ReviewTest is Base {
    // ----- limits -----

    /// A payee can reach their own goal with their own money, and gets it straight back with everyone else's.
    function test_limit_thePayeeCanTopUpTheirOwnFund() public {
        Pot pot = _createPot(100 * USDT, 1 days);
        (address alice,) = _slip("alice");
        (address payeesOwnSlip,) = _slip("the payee's own slip");
        _contribute(pot, alice, 60 * USDT);
        _contribute(pot, payeesOwnSlip, 40 * USDT);

        assertEq(uint256(pot.status()), uint256(Pot.Status.GoalMet));
        assertEq(pot.refundable(alice), 0);
        pot.release();
        assertEq(usdt.balanceOf(payee), 100 * USDT);
    }

    /// The cap is on the goal. The payment that reaches it is counted whole, so a fund can end above it.
    function test_limit_theLastPaymentCanPassTheGoal() public {
        Pot pot = _createPot(MAX_GOAL, 1 days);
        (address alice,) = _slip("alice");
        (address bob,) = _slip("bob");
        _contribute(pot, alice, 99 * USDT);
        assertTrue(_contribute(pot, bob, 25 * USDT));
        assertEq(pot.release(), 124 * USDT);
    }

    /// Money sent to the fund's own address, instead of through the site, belongs to no slip and can't come out.
    function test_limit_moneySentStraightToTheFundIsStuck() public {
        Pot pot = _createPot(10 * USDT, 1 days);
        (address alice,) = _slip("alice");
        usdt.mint(address(pot), 7 * USDT);
        _contribute(pot, alice, 10 * USDT);
        assertEq(pot.release(), 10 * USDT);
        assertEq(usdt.balanceOf(address(pot)), 7 * USDT);
    }

    // ----- re-entry -----

    function _hooked(uint256 goal)
        private
        returns (HookToken token, Pot pot, Reentrant attacker, address victim)
    {
        token = new HookToken();
        factory = new PotFactory(IERC20(address(token)), MIN_GOAL, MAX_GOAL);
        pot = _createPot(goal, 1 days);
        (victim,) = _slip("waiting");
        attacker = new Reentrant(pot, victim);
    }

    /// Without the guard, money swept inside another sweep would be credited twice.
    function test_reentry_aSweepInsideASweepFails() public {
        (HookToken token, Pot pot, Reentrant attacker, address waiting) = _hooked(100 * USDT);
        (address alice,) = _slip("alice");
        token.mint(pot.forwarderOf(alice), 5 * USDT);
        token.mint(pot.forwarderOf(waiting), 5 * USDT);
        token.setObserver(address(attacker));
        pot.sweep(alice);
        assertGt(attacker.tries(), 0);
        assertEq(attacker.successes(), 0);
        assertEq(pot.raised(), 5 * USDT);
    }

    function test_reentry_aSweepInsideAReleaseFails() public {
        (HookToken token, Pot pot, Reentrant attacker, address waiting) = _hooked(5 * USDT);
        (address alice,) = _slip("alice");
        token.mint(pot.forwarderOf(alice), 5 * USDT);
        pot.sweep(alice);
        token.mint(pot.forwarderOf(waiting), 5 * USDT);
        token.setObserver(address(attacker));
        pot.release();
        assertGt(attacker.tries(), 0);
        assertEq(attacker.successes(), 0);
        assertEq(token.balanceOf(payee), 5 * USDT);
    }

    function test_reentry_aSweepInsideARefundFails() public {
        (HookToken token, Pot pot, Reentrant attacker, address waiting) = _hooked(100 * USDT);
        (address alice, uint256 aliceKey) = _slip("alice");
        token.mint(pot.forwarderOf(alice), 5 * USDT);
        pot.sweep(alice);
        vm.warp(vm.getBlockTimestamp() + 2 days);
        token.mint(pot.forwarderOf(waiting), 5 * USDT);
        token.setObserver(address(attacker));
        uint256 expiry = vm.getBlockTimestamp() + 30 minutes;
        bytes memory signature = _signRefund(pot, aliceKey, oneClickDeposit, 5 * USDT, expiry);
        pot.refund(alice, oneClickDeposit, 5 * USDT, expiry, signature);
        assertGt(attacker.tries(), 0);
        assertEq(attacker.successes(), 0);
        assertEq(token.balanceOf(oneClickDeposit), 5 * USDT);
    }
}
