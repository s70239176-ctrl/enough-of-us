// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title SlipForwarder
/// @notice A one-time landing address for a single contribution.
/// @dev The swap service (NEAR Intents 1Click) delivers USDT here as a plain transfer, which carries no
///      sender information. Because every return slip gets its own forwarder at a CREATE2 address that only
///      its pot can deploy, the pot can tell whose money is whose without ever learning who the person is.
///      Deployed as an EIP-1167 clone and initialised by the pot in the same transaction, so nobody else can
///      take control of it. It stays usable after the first flush: if money arrives twice (for example a
///      failed refund swap returning USDT here), the pot can flush it again.
contract SlipForwarder {
    using SafeERC20 for IERC20;

    /// @notice The only address allowed to move money out of this forwarder.
    address public pot;

    error AlreadyInitialized();
    error OnlyPot();

    /// @dev Locks the implementation itself; clones start with empty storage and are initialised by their pot.
    constructor() {
        pot = address(0xdead);
    }

    /// @notice Binds this forwarder to the caller. Called by the pot in the same transaction that deploys it.
    function initialize() external {
        if (pot != address(0)) revert AlreadyInitialized();
        pot = msg.sender;
    }

    /// @notice Moves this forwarder's entire balance of `token` to its pot.
    /// @return amount The amount moved.
    function flush(IERC20 token) external returns (uint256 amount) {
        if (msg.sender != pot) revert OnlyPot();
        amount = token.balanceOf(address(this));
        if (amount != 0) token.safeTransfer(msg.sender, amount);
    }
}
