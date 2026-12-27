// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {Base} from "./utils/Base.t.sol";
import {Pot} from "../src/Pot.sol";
import {SlipForwarder} from "../src/SlipForwarder.sol";

contract SlipForwarderTest is Base {
    Pot internal pot;
    address internal slip;

    function setUp() public override {
        super.setUp();
        pot = _createPot(25 * USDT, 1 days);
        (slip,) = _slip("slip");
        _contribute(pot, slip, 5 * USDT); // deploys the forwarder
    }

    function test_onlyItsPotCanFlush() public {
        SlipForwarder forwarder = SlipForwarder(pot.forwarderOf(slip));
        usdt.mint(address(forwarder), 1 * USDT);
        vm.expectRevert(SlipForwarder.OnlyPot.selector);
        forwarder.flush(IERC20(address(usdt)));
        vm.prank(relayer);
        vm.expectRevert(SlipForwarder.OnlyPot.selector);
        forwarder.flush(IERC20(address(usdt)));
    }

    function test_cannotBeReinitialised() public {
        SlipForwarder forwarder = SlipForwarder(pot.forwarderOf(slip));
        vm.expectRevert(SlipForwarder.AlreadyInitialized.selector);
        forwarder.initialize();
    }

    function test_implementationIsLocked() public {
        SlipForwarder impl = SlipForwarder(factory.FORWARDER_IMPLEMENTATION());
        vm.expectRevert(SlipForwarder.AlreadyInitialized.selector);
        impl.initialize();
    }

    function test_nobodyElseCanPreDeployAtTheForwarderAddress() public {
        // The address is a CREATE2 output of the pot itself; deploying the same clone from anywhere else lands
        // at a different address.
        (address other,) = _slip("other slip");
        address predicted = pot.forwarderOf(other);
        SlipForwarder impostor = new SlipForwarder();
        assertTrue(address(impostor) != predicted);
        assertEq(predicted.code.length, 0);
    }
}
