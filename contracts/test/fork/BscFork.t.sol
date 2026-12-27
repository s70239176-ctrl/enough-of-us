// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PotFactory} from "../../src/PotFactory.sol";
import {Pot} from "../../src/Pot.sol";

/// @notice Both endings against the real USDT contract on a fork of BNB Chain mainnet.
/// @dev Runs only when BSC_RPC_URL is set:  BSC_RPC_URL=https://bsc-dataseed.bnbchain.org forge test --mc BscFork
contract BscForkTest is Test {
    IERC20 internal constant USDT = IERC20(0x55d398326f99059fF775485246999027B3197955);

    PotFactory internal factory;
    uint256 internal payeeKey = 0xA11CE;
    address internal payee;

    function setUp() public {
        string memory rpc = vm.envOr("BSC_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 56, "not BNB Chain mainnet");
        factory = new PotFactory(USDT, 1e18, 100e18);
        payee = vm.addr(payeeKey);
    }

    function _pot(uint256 goal, bytes32 salt) internal returns (Pot) {
        PotFactory.PotParams memory p = PotFactory.PotParams({
            payee: payee,
            goal: goal,
            deadline: uint64(vm.getBlockTimestamp() + 10 minutes),
            salt: salt,
            title: "Fork test pot",
            details: "Real USDT on a BNB Chain mainnet fork."
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payeeKey, factory.createPotDigest(p));
        return Pot(factory.createPot(p, abi.encodePacked(r, s, v)));
    }

    /// 1Click pays the forwarder with a real USDT transfer; we simulate that with a holder's transfer.
    function _deliver(Pot pot, address slip, uint256 amount) internal {
        address forwarder = pot.forwarderOf(slip);
        deal(address(USDT), address(this), amount);
        assertTrue(USDT.transfer(forwarder, amount));
        pot.sweep(slip);
    }

    function test_fork_goalMet_payeeIsPaidInRealUsdt() public {
        Pot pot = _pot(10e18, bytes32("met"));
        _deliver(pot, makeAddr("slip a"), 5e18);
        _deliver(pot, makeAddr("slip b"), 5e18);
        uint256 before = USDT.balanceOf(payee);
        pot.release();
        assertEq(USDT.balanceOf(payee) - before, 10e18);
        assertEq(USDT.balanceOf(address(pot)), 0);
    }

    function test_fork_goalMissed_slipRefundsToItsSignedDestination() public {
        Pot pot = _pot(25e18, bytes32("missed"));
        (address slip, uint256 slipKey) = makeAddrAndKey("slip c");
        _deliver(pot, slip, 5e18);
        vm.warp(pot.deadline());

        address depositAddress = makeAddr("1click deposit address for the refund swap");
        uint256 expiry = vm.getBlockTimestamp() + 1 hours;
        bytes32 digest = pot.refundDigest(slip, depositAddress, 5e18, 0, expiry);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(slipKey, digest);
        vm.prank(makeAddr("relayer"));
        pot.refund(slip, depositAddress, 5e18, expiry, abi.encodePacked(r, s, v));

        assertEq(USDT.balanceOf(depositAddress), 5e18);
        assertEq(USDT.balanceOf(address(pot)), 0);
    }
}
