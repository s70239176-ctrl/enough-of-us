// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {PotFactory} from "../src/PotFactory.sol";
import {MockUSDT} from "./utils/Mocks.sol";

contract SixDecimals is ERC20("Six", "SIX") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

contract DeployTest is Test {
    Deploy internal script = new Deploy();

    function test_deploy_setsTheTokenAndTheSmallGoalLimits() public {
        MockUSDT token = new MockUSDT();
        PotFactory factory = script.deploy(token);
        assertEq(address(factory.TOKEN()), address(token));
        assertEq(factory.MIN_GOAL(), 1e18);
        assertEq(factory.MAX_GOAL(), 100e18);
        assertGt(factory.POT_IMPLEMENTATION().code.length, 0);
        assertGt(factory.FORWARDER_IMPLEMENTATION().code.length, 0);
    }

    /// The limits are written for an 18-decimal token; BNB Chain's USDT has 18, most other chains' USDT has 6.
    function test_deploy_refusesATokenWithOtherDecimals() public {
        SixDecimals token = new SixDecimals();
        vm.expectRevert(abi.encodeWithSelector(Deploy.UnexpectedDecimals.selector, 6));
        script.deploy(token);
    }

    function test_run_refusesAnyChainButBnbChain() public {
        vm.chainId(97);
        vm.expectRevert(abi.encodeWithSelector(Deploy.WrongChain.selector, 97));
        script.run();
    }
}
