// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {PotFactory} from "../src/PotFactory.sol";
import {Pot} from "../src/Pot.sol";
import {MockUSDT} from "./utils/Mocks.sol";

/// @notice Fixed EIP-712 vectors. The web app's test (app/src/lib/eip712.test.ts) recomputes the same digests
///         with viem from the same inputs, so the browser and the contracts provably sign and verify the same
///         bytes. If either side changes, one of the two tests fails.
contract VectorsTest is Test {
    address internal constant FACTORY = 0x1111111111111111111111111111111111111111;
    address internal constant PAYEE = 0x2222222222222222222222222222222222222222;
    address internal constant SLIP = 0x3333333333333333333333333333333333333333;
    address internal constant DEPOSIT = 0x4444444444444444444444444444444444444444;

    // Pinned values. app/src/lib/eip712.test.ts asserts the same numbers from its own implementation.
    bytes32 internal constant EXPECTED_CREATE_DIGEST =
        0xab5eb2c2f6bb80bd0b686cb99de34fb52d8fa88019070762669b0d5736f07b5c;
    bytes32 internal constant EXPECTED_REFUND_DIGEST =
        0x16147e45c86074c114222c450a6d1f6eb18302dbc56c60e010eb215a56263e83;
    address internal constant EXPECTED_PREDICTED_POT = 0x3570606598a2526204bC71d3F9a7977e130F21A4;
    address internal constant EXPECTED_POT = 0xeFf456dc27FA93cb0dA7f120482BD42B04f6B77b;
    address internal constant EXPECTED_POT_IMPLEMENTATION = 0x15452EC016c4dc8c549E7fe6Ff4b26324Ea8b7A4;
    address internal constant EXPECTED_FORWARDER_IMPLEMENTATION = 0x8F7a45eBDe059392E46A46DCc14AB24681A961Ea;
    address internal constant EXPECTED_FORWARDER = 0x6A31Cb5CA3e31B5C080E6e0c4efE9Ab134f39917;
    address internal constant EXPECTED_DEPLOYED_FACTORY = 0x3f355426F7B1d3f729E4716A5837747242818ACb;
    address internal constant EXPECTED_DEPLOYED_FORWARDER_IMPLEMENTATION =
        0xA97A10ae81BEC053d0bf8f05354168D51c123FD4;
    address internal constant EXPECTED_DEPLOYED_POT_IMPLEMENTATION =
        0xb6edb258a8A4442D79a463780E0035197eaAf14A;

    function test_vectors() public {
        vm.chainId(56);
        vm.warp(1_766_000_000);
        MockUSDT usdt = new MockUSDT();
        deployCodeTo(
            "PotFactory.sol:PotFactory",
            abi.encode(IERC20(address(usdt)), uint256(1e18), uint256(100e18)),
            FACTORY
        );
        PotFactory factory = PotFactory(FACTORY);

        PotFactory.PotParams memory p = PotFactory.PotParams({
            payee: PAYEE,
            goal: 25e18,
            deadline: 1_766_086_400,
            salt: bytes32(uint256(42)),
            title: "Legal defence pot",
            details: "Pays one named lawyer if the goal is met."
        });
        bytes32 createDigest = factory.createPotDigest(p);
        address potAddr = factory.predictPot(p);

        // A pot clone at the predicted address is all refundDigest needs.
        uint256 payeeKey = 0xA11CE;
        p.payee = vm.addr(payeeKey);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payeeKey, factory.createPotDigest(p));
        Pot pot = Pot(factory.createPot(p, abi.encodePacked(r, s, v)));
        bytes32 refundDigest = pot.refundDigest(SLIP, DEPOSIT, 5e18, 0, 1_766_090_000);

        emit log_named_bytes32("createDigest", createDigest);
        emit log_named_address("predictedPot(PAYEE)", potAddr);
        emit log_named_address("pot(alice payee)", address(pot));
        emit log_named_address("payee", p.payee);
        emit log_named_address("potImplementation", factory.POT_IMPLEMENTATION());
        emit log_named_address("forwarderImplementation", factory.FORWARDER_IMPLEMENTATION());
        emit log_named_address("forwarderOf(SLIP)", pot.forwarderOf(SLIP));
        emit log_named_bytes32("refundDigest", refundDigest);

        assertEq(createDigest, EXPECTED_CREATE_DIGEST);
        assertEq(refundDigest, EXPECTED_REFUND_DIGEST);
        assertEq(potAddr, EXPECTED_PREDICTED_POT);
        assertEq(address(pot), EXPECTED_POT);
        assertEq(factory.POT_IMPLEMENTATION(), EXPECTED_POT_IMPLEMENTATION);
        assertEq(factory.FORWARDER_IMPLEMENTATION(), EXPECTED_FORWARDER_IMPLEMENTATION);
        assertEq(pot.forwarderOf(SLIP), EXPECTED_FORWARDER);
    }

    /// A real deployment (plain CREATE): the factory's constructor deploys the forwarder implementation at its
    /// nonce 1 and the pot implementation at nonce 2. The app derives both from the factory address alone.
    function test_vectors_implementationsFollowTheFactoryNonce() public {
        address deployer = 0x5555555555555555555555555555555555555555;
        IERC20 usdt = IERC20(address(new MockUSDT())); // created first: vm.prank applies to the next call only
        vm.setNonce(deployer, 7);
        vm.prank(deployer);
        PotFactory factory = new PotFactory(usdt, 1e18, 100e18);

        assertEq(address(factory), vm.computeCreateAddress(deployer, 7));
        assertEq(factory.FORWARDER_IMPLEMENTATION(), vm.computeCreateAddress(address(factory), 1));
        assertEq(factory.POT_IMPLEMENTATION(), vm.computeCreateAddress(address(factory), 2));
        assertEq(address(factory), EXPECTED_DEPLOYED_FACTORY);
        assertEq(factory.FORWARDER_IMPLEMENTATION(), EXPECTED_DEPLOYED_FORWARDER_IMPLEMENTATION);
        assertEq(factory.POT_IMPLEMENTATION(), EXPECTED_DEPLOYED_POT_IMPLEMENTATION);
    }
}
