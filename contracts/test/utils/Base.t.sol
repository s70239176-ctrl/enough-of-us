// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PotFactory} from "../../src/PotFactory.sol";
import {Pot} from "../../src/Pot.sol";
import {MockUSDT} from "./Mocks.sol";

/// @dev Shared fixtures. "Delivering" money to a forwarder stands in for NEAR Intents 1Click, which pays the
///      forwarder with a plain token transfer.
abstract contract Base is Test {
    uint256 internal constant USDT = 1e18;
    uint256 internal constant MIN_GOAL = 1 * USDT;
    uint256 internal constant MAX_GOAL = 100 * USDT;

    MockUSDT internal usdt;
    PotFactory internal factory;

    uint256 internal payeeKey = 0xA11CE;
    address internal payee;
    address internal relayer = makeAddr("relayer");
    address internal oneClickDeposit = makeAddr("1click refund deposit address");

    function setUp() public virtual {
        vm.warp(1_766_000_000); // a fixed, realistic December 2026 time
        usdt = new MockUSDT();
        factory = new PotFactory(IERC20(address(usdt)), MIN_GOAL, MAX_GOAL);
        payee = vm.addr(payeeKey);
    }

    // ----- pot creation -----

    function _params(uint256 goal, uint256 duration) internal view returns (PotFactory.PotParams memory p) {
        p = PotFactory.PotParams({
            payee: payee,
            goal: goal,
            deadline: uint64(vm.getBlockTimestamp() + duration),
            salt: bytes32(uint256(1)),
            title: "Legal defence pot",
            details: "Pays one named lawyer if the goal is met. Otherwise everyone is refunded."
        });
    }

    function _signCreate(uint256 key, PotFactory.PotParams memory p) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, factory.createPotDigest(p));
        return abi.encodePacked(r, s, v);
    }

    function _createPot(uint256 goal, uint256 duration) internal returns (Pot pot) {
        PotFactory.PotParams memory p = _params(goal, duration);
        vm.prank(relayer);
        pot = Pot(factory.createPot(p, _signCreate(payeeKey, p)));
    }

    // ----- contributions -----

    function _slip(string memory label) internal returns (address slip, uint256 key) {
        (slip, key) = makeAddrAndKey(label);
    }

    /// @dev What 1Click does: a plain USDT transfer to the slip's forwarder.
    function _deliver(Pot pot, address slip, uint256 amount) internal {
        usdt.mint(pot.forwarderOf(slip), amount);
    }

    function _contribute(Pot pot, address slip, uint256 amount) internal returns (bool counted) {
        _deliver(pot, slip, amount);
        vm.prank(relayer);
        (, counted) = pot.sweep(slip);
    }

    // ----- refunds -----

    function _signRefund(Pot pot, uint256 slipKey, address to, uint256 amount, uint256 expiry)
        internal
        view
        returns (bytes memory)
    {
        address slip = vm.addr(slipKey);
        bytes32 digest = pot.refundDigest(slip, to, amount, pot.nonces(slip), expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(slipKey, digest);
        return abi.encodePacked(r, s, v);
    }

    function _refund(Pot pot, uint256 slipKey, address to) internal returns (uint256 amount) {
        address slip = vm.addr(slipKey);
        amount = pot.refundable(slip);
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes memory sig = _signRefund(pot, slipKey, to, amount, expiry);
        vm.prank(relayer);
        pot.refund(slip, to, amount, expiry, sig);
    }
}
