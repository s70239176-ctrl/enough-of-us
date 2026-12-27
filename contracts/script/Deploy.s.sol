// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {PotFactory} from "../src/PotFactory.sol";

/// @notice Deploys the pot factory (which deploys both implementations) to BNB Chain mainnet.
/// @dev Dry run, sends nothing:
///        forge script contracts/script/Deploy.s.sol --fork-url $BSC_RPC_URL
///      The deployer has no role afterwards: the factory has no owner and nothing can be upgraded.
contract Deploy is Script {
    /// @notice Tether USD on BNB Chain.
    address public constant BSC_USDT = 0x55d398326f99059fF775485246999027B3197955;

    error WrongChain(uint256 chainId);
    error UnexpectedDecimals(uint8 decimals);

    function run() external returns (PotFactory factory) {
        if (block.chainid != 56) revert WrongChain(block.chainid);
        vm.startBroadcast();
        factory = deploy(IERC20Metadata(BSC_USDT));
        vm.stopBroadcast();

        console.log("PotFactory              ", address(factory));
        console.log("Forwarder implementation", factory.FORWARDER_IMPLEMENTATION());
        console.log("Pot implementation      ", factory.POT_IMPLEMENTATION());
    }

    /// @notice Goal limits are $1 to $100: small on purpose while the contracts are unaudited.
    function deploy(IERC20Metadata token) public returns (PotFactory) {
        uint8 decimals = token.decimals();
        if (decimals != 18) revert UnexpectedDecimals(decimals);
        return new PotFactory(IERC20(address(token)), 1e18, 100e18);
    }
}
