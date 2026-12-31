// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {Base} from "./utils/Base.t.sol";
import {MockSmartWallet} from "./utils/Mocks.sol";
import {PotFactory} from "../src/PotFactory.sol";
import {Pot} from "../src/Pot.sol";

contract PotFactoryTest is Base {
    event PotCreated(
        address indexed pot,
        address indexed payee,
        uint256 goal,
        uint64 deadline,
        string title,
        string details,
        address submitter
    );

    function test_constructor_setsTermsAndImplementations() public view {
        assertEq(address(factory.TOKEN()), address(usdt));
        assertEq(factory.MIN_GOAL(), MIN_GOAL);
        assertEq(factory.MAX_GOAL(), MAX_GOAL);
        assertGt(factory.POT_IMPLEMENTATION().code.length, 0);
        assertGt(factory.FORWARDER_IMPLEMENTATION().code.length, 0);
        assertEq(Pot(factory.POT_IMPLEMENTATION()).FACTORY(), address(factory));
    }

    function test_constructor_rejectsBadConfig() public {
        vm.expectRevert(PotFactory.ZeroAddress.selector);
        new PotFactory(IERC20(address(0)), MIN_GOAL, MAX_GOAL);
        vm.expectRevert(PotFactory.InvalidGoalBounds.selector);
        new PotFactory(IERC20(address(usdt)), 0, MAX_GOAL);
        vm.expectRevert(PotFactory.InvalidGoalBounds.selector);
        new PotFactory(IERC20(address(usdt)), MAX_GOAL + 1, MAX_GOAL);
    }

    function test_createPot_anyoneCanSubmitThePayeesSignature() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        bytes memory sig = _signCreate(payeeKey, p);
        address predicted = factory.predictPot(p);

        vm.expectEmit(true, true, false, true, address(factory));
        emit PotCreated(predicted, payee, p.goal, p.deadline, p.title, p.details, relayer);
        vm.prank(relayer);
        address potAddr = factory.createPot(p, sig);

        assertEq(potAddr, predicted);
        assertTrue(factory.isPot(potAddr));
        assertEq(factory.potCount(), 1);
        Pot pot = Pot(potAddr);
        assertEq(address(pot.token()), address(usdt));
        assertEq(pot.payee(), payee);
        assertEq(pot.goal(), p.goal);
        assertEq(pot.deadline(), p.deadline);
        assertEq(pot.title(), p.title);
        assertEq(pot.details(), p.details);
        assertEq(pot.createdAt(), vm.getBlockTimestamp());
        assertEq(uint8(pot.status()), uint8(Pot.Status.Open));
    }

    function test_createPot_storesMaximumLengthTextOnChain() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.title = string(new bytes(80));
        p.details = string(new bytes(600));
        Pot pot = Pot(factory.createPot(p, _signCreate(payeeKey, p)));
        assertEq(bytes(pot.title()).length, 80);
        assertEq(bytes(pot.details()).length, 600);
    }

    function test_createPot_rejectsSignatureFromSomeoneElse() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        bytes memory sig = _signCreate(0xBAD, p);
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(p, sig);
    }

    function test_createPot_rejectsAnyChangedTerm() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        bytes memory sig = _signCreate(payeeKey, p);

        PotFactory.PotParams memory changed = _params(25 * USDT, 1 days);
        changed.goal = 26 * USDT;
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(changed, sig);

        changed = _params(25 * USDT, 1 days);
        changed.title = "Something else";
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(changed, sig);

        changed = _params(25 * USDT, 1 days);
        changed.details = "Different details";
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(changed, sig);

        changed = _params(25 * USDT, 1 days);
        changed.deadline += 1;
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(changed, sig);
    }

    function test_createPot_sameSignatureCannotCreateTwice() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        bytes memory sig = _signCreate(payeeKey, p);
        address first = factory.createPot(p, sig);
        vm.expectRevert(abi.encodeWithSelector(PotFactory.PotAlreadyExists.selector, first));
        factory.createPot(p, sig);
    }

    function test_createPot_differentSaltGivesADifferentPot() public {
        PotFactory.PotParams memory a = _params(25 * USDT, 1 days);
        PotFactory.PotParams memory b = _params(25 * USDT, 1 days);
        b.salt = bytes32(uint256(2));
        address potA = factory.createPot(a, _signCreate(payeeKey, a));
        address potB = factory.createPot(b, _signCreate(payeeKey, b));
        assertTrue(potA != potB);
        address[] memory page = factory.pots(0, 10);
        assertEq(page.length, 2);
        assertEq(page[0], potA);
        assertEq(page[1], potB);
    }

    function test_createPot_acceptsAContractWalletPayee() public {
        uint256 ownerKey = 0xC0FFEE;
        MockSmartWallet wallet = new MockSmartWallet(vm.addr(ownerKey));
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.payee = address(wallet);
        address pot = factory.createPot(p, _signCreate(ownerKey, p));
        assertEq(Pot(pot).payee(), address(wallet));

        PotFactory.PotParams memory q = _params(25 * USDT, 1 days);
        q.payee = address(wallet);
        q.salt = bytes32(uint256(9));
        bytes memory wrongOwnerSig = _signCreate(0xBAD, q);
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(q, wrongOwnerSig);
    }

    /// Regression: on BNB Chain mainnet the test payee's account carries an EIP-7702 delegation (0xef0100...),
    /// and wallets now upgrade real users' accounts the same way. Their own key must still be accepted.
    function test_createPot_acceptsAnAccountWithDelegatedCode() public {
        vm.etch(payee, abi.encodePacked(hex"ef0100", address(usdt)));
        assertGt(payee.code.length, 0);
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        address pot = factory.createPot(p, _signCreate(payeeKey, p));
        assertEq(Pot(pot).payee(), payee);

        PotFactory.PotParams memory q = _params(25 * USDT, 1 days);
        q.salt = bytes32(uint256(5));
        bytes memory strangerSig = _signCreate(0xBAD, q);
        vm.expectRevert(PotFactory.InvalidPayeeSignature.selector);
        factory.createPot(q, strangerSig);
    }

    function test_createPot_goalBounds() public {
        PotFactory.PotParams memory p = _params(MAX_GOAL + 1, 1 days);
        bytes memory sig = _signCreate(payeeKey, p);
        vm.expectRevert(abi.encodeWithSelector(PotFactory.GoalOutOfRange.selector, MIN_GOAL, MAX_GOAL));
        factory.createPot(p, sig);

        p = _params(MIN_GOAL - 1, 1 days);
        sig = _signCreate(payeeKey, p);
        vm.expectRevert(abi.encodeWithSelector(PotFactory.GoalOutOfRange.selector, MIN_GOAL, MAX_GOAL));
        factory.createPot(p, sig);

        p = _params(MIN_GOAL, 1 days);
        factory.createPot(p, _signCreate(payeeKey, p));
        p = _params(MAX_GOAL, 1 days);
        factory.createPot(p, _signCreate(payeeKey, p));
    }

    function test_createPot_deadlineBounds() public {
        uint256 earliest = vm.getBlockTimestamp() + factory.MIN_DURATION();
        uint256 latest = vm.getBlockTimestamp() + factory.MAX_DURATION();

        PotFactory.PotParams memory p = _params(25 * USDT, factory.MIN_DURATION() - 1);
        bytes memory sig = _signCreate(payeeKey, p);
        vm.expectRevert(abi.encodeWithSelector(PotFactory.DeadlineOutOfRange.selector, earliest, latest));
        factory.createPot(p, sig);

        p = _params(25 * USDT, factory.MAX_DURATION() + 1);
        sig = _signCreate(payeeKey, p);
        vm.expectRevert(abi.encodeWithSelector(PotFactory.DeadlineOutOfRange.selector, earliest, latest));
        factory.createPot(p, sig);

        p = _params(25 * USDT, factory.MIN_DURATION());
        factory.createPot(p, _signCreate(payeeKey, p));
        p = _params(25 * USDT, factory.MAX_DURATION());
        factory.createPot(p, _signCreate(payeeKey, p));
    }

    function test_createPot_signatureGoesStaleOnceTheDeadlineIsTooClose() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 10 minutes);
        bytes memory sig = _signCreate(payeeKey, p);
        vm.warp(vm.getBlockTimestamp() + 6 minutes);
        vm.expectPartialRevert(PotFactory.DeadlineOutOfRange.selector);
        factory.createPot(p, sig);
    }

    function test_createPot_textLimits() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.title = "";
        bytes memory sig = _signCreate(payeeKey, p);
        vm.expectRevert(PotFactory.TitleLength.selector);
        factory.createPot(p, sig);

        p = _params(25 * USDT, 1 days);
        p.title = string(new bytes(81));
        sig = _signCreate(payeeKey, p);
        vm.expectRevert(PotFactory.TitleLength.selector);
        factory.createPot(p, sig);

        p = _params(25 * USDT, 1 days);
        p.details = string(new bytes(601));
        sig = _signCreate(payeeKey, p);
        vm.expectRevert(PotFactory.DetailsTooLong.selector);
        factory.createPot(p, sig);
    }

    function test_createPot_rejectsZeroPayee() public {
        PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
        p.payee = address(0);
        vm.expectRevert(PotFactory.ZeroAddress.selector);
        factory.createPot(p, "");
    }

    function test_pots_paginates() public {
        for (uint256 i = 0; i < 5; ++i) {
            PotFactory.PotParams memory p = _params(25 * USDT, 1 days);
            p.salt = bytes32(i);
            factory.createPot(p, _signCreate(payeeKey, p));
        }
        assertEq(factory.pots(0, 2).length, 2);
        assertEq(factory.pots(4, 10).length, 1);
        assertEq(factory.pots(5, 10).length, 0);
        assertEq(factory.pots(99, 10).length, 0);
    }

    /// Defensive checks the factory never trips, exercised directly against a stand-alone Pot.
    function test_pot_rejectsZeroAddressesEvenFromItsFactory() public {
        vm.expectRevert(Pot.ZeroAddress.selector);
        new Pot(address(0));

        // This test contract deploys the pot, so it is the pot's FACTORY. A clone of it starts uninitialised.
        Pot impl = new Pot(factory.FORWARDER_IMPLEMENTATION());
        Pot clone = Pot(_cloneOf(address(impl)));
        vm.expectRevert(Pot.OnlyFactory.selector);
        vm.prank(relayer);
        clone.initialize(IERC20(address(usdt)), payee, 1, 1, "t", "");
        vm.expectRevert(Pot.ZeroAddress.selector);
        clone.initialize(IERC20(address(0)), payee, 1, 1, "t", "");
        vm.expectRevert(Pot.ZeroAddress.selector);
        clone.initialize(IERC20(address(usdt)), address(0), 1, 1, "t", "");
        clone.initialize(IERC20(address(usdt)), payee, 1, 1, "t", "");
        assertEq(clone.payee(), payee);
    }

    function _cloneOf(address impl) private returns (address instance) {
        bytes memory code = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", impl, hex"5af43d82803e903d91602b57fd5bf3"
        );
        assembly ("memory-safe") {
            instance := create(0, add(code, 0x20), mload(code))
        }
        require(instance != address(0), "clone failed");
    }

    function test_onlyFactoryCanInitialiseAndOnlyOnce() public {
        Pot pot = _createPot(25 * USDT, 1 days);
        vm.expectRevert(Pot.OnlyFactory.selector);
        pot.initialize(IERC20(address(usdt)), address(this), 1, 1, "t", "");

        vm.prank(address(factory));
        vm.expectRevert(Pot.AlreadyInitialized.selector);
        pot.initialize(IERC20(address(usdt)), address(this), 1, 1, "t", "");

        // The implementation itself is locked too.
        Pot impl = Pot(factory.POT_IMPLEMENTATION());
        vm.prank(address(factory));
        vm.expectRevert(Pot.AlreadyInitialized.selector);
        impl.initialize(IERC20(address(usdt)), address(this), 1, 1, "t", "");
    }
}
