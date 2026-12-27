// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {Pot} from "./Pot.sol";
import {SlipForwarder} from "./SlipForwarder.sol";

/// @title PotFactory
/// @notice Creates pots. A pot exists only if its payee signed its exact terms, so nobody can raise money in
///         someone else's name or point a pot at the wrong address.
/// @dev Anyone may submit the payee's signature (for example a relayer paying the gas). The pot's address is
///      derived from the signed terms, so the same signature can never create a second pot.
contract PotFactory is EIP712 {
    /// @notice A pot's terms, as the payee signs them.
    struct PotParams {
        address payee;
        uint256 goal;
        uint64 deadline;
        bytes32 salt;
        string title;
        string details;
    }

    /// @notice EIP-712 type the payee signs. Wallets show the title and details in plain text when signing.
    bytes32 public constant CREATE_POT_TYPEHASH = keccak256(
        "CreatePot(address payee,uint256 goal,uint64 deadline,bytes32 salt,string title,string details)"
    );

    uint256 public constant MIN_DURATION = 5 minutes;
    uint256 public constant MAX_DURATION = 60 days;
    uint256 public constant MAX_TITLE_BYTES = 80;
    uint256 public constant MAX_DETAILS_BYTES = 600;

    /// @notice The token every pot from this factory holds (USDT on BNB Chain).
    IERC20 public immutable TOKEN;
    /// @notice Smallest allowed goal.
    uint256 public immutable MIN_GOAL;
    /// @notice Largest allowed goal. Kept small while the contracts are unaudited.
    uint256 public immutable MAX_GOAL;
    address public immutable POT_IMPLEMENTATION;
    address public immutable FORWARDER_IMPLEMENTATION;

    /// @notice True for every pot this factory created.
    mapping(address => bool) public isPot;
    address[] private _pots;

    event PotCreated(
        address indexed pot,
        address indexed payee,
        uint256 goal,
        uint64 deadline,
        string title,
        string details,
        address submitter
    );

    error ZeroAddress();
    error InvalidGoalBounds();
    error GoalOutOfRange(uint256 min, uint256 max);
    error DeadlineOutOfRange(uint256 earliest, uint256 latest);
    error TitleLength();
    error DetailsTooLong();
    error InvalidPayeeSignature();
    error PotAlreadyExists(address pot);

    constructor(IERC20 token, uint256 minGoal, uint256 maxGoal) EIP712("Enough of Us", "1") {
        if (address(token) == address(0)) revert ZeroAddress();
        if (minGoal == 0 || minGoal > maxGoal) revert InvalidGoalBounds();
        TOKEN = token;
        MIN_GOAL = minGoal;
        MAX_GOAL = maxGoal;
        FORWARDER_IMPLEMENTATION = address(new SlipForwarder());
        POT_IMPLEMENTATION = address(new Pot(FORWARDER_IMPLEMENTATION));
    }

    /// @notice Creates a pot from terms its payee signed.
    /// @param p The terms.
    /// @param payeeSignature The payee's EIP-712 signature over `p`: from the account's own key (including
    ///        accounts with EIP-7702 delegated code), or ERC-1271 for a contract wallet.
    /// @return pot The new pot's address (equal to {predictPot}).
    function createPot(PotParams calldata p, bytes calldata payeeSignature) external returns (address pot) {
        _validate(p);
        bytes32 structHash = _structHash(p);
        if (!_isPayeeSignature(p.payee, _hashTypedDataV4(structHash), payeeSignature)) {
            revert InvalidPayeeSignature();
        }
        address predicted = Clones.predictDeterministicAddress(POT_IMPLEMENTATION, structHash);
        if (isPot[predicted]) revert PotAlreadyExists(predicted);

        pot = Clones.cloneDeterministic(POT_IMPLEMENTATION, structHash);
        isPot[pot] = true;
        _pots.push(pot);
        // The only call before this is the clone's deployment, which runs fixed EIP-1167 code with no callbacks.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PotCreated(pot, p.payee, p.goal, p.deadline, p.title, p.details, msg.sender);
        Pot(pot).initialize(TOKEN, p.payee, p.goal, p.deadline, p.title, p.details);
    }

    /// @notice The address a pot with these terms will have.
    function predictPot(PotParams calldata p) external view returns (address) {
        return Clones.predictDeterministicAddress(POT_IMPLEMENTATION, _structHash(p));
    }

    /// @notice The EIP-712 digest the payee signs for these terms.
    function createPotDigest(PotParams calldata p) external view returns (bytes32) {
        return _hashTypedDataV4(_structHash(p));
    }

    /// @notice Number of pots created.
    function potCount() external view returns (uint256) {
        return _pots.length;
    }

    /// @notice A page of pots, newest last.
    function pots(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 total = _pots.length;
        if (offset >= total) return new address[](0);
        uint256 end = offset + limit > total ? total : offset + limit;
        page = new address[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = _pots[i];
        }
    }

    function _validate(PotParams calldata p) private view {
        if (p.payee == address(0)) revert ZeroAddress();
        if (p.goal < MIN_GOAL || p.goal > MAX_GOAL) revert GoalOutOfRange(MIN_GOAL, MAX_GOAL);
        uint256 earliest = block.timestamp + MIN_DURATION;
        uint256 latest = block.timestamp + MAX_DURATION;
        // forge-lint: disable-next-line(block-timestamp)
        if (p.deadline < earliest || p.deadline > latest) revert DeadlineOutOfRange(earliest, latest);
        uint256 titleLength = bytes(p.title).length;
        if (titleLength == 0 || titleLength > MAX_TITLE_BYTES) revert TitleLength();
        if (bytes(p.details).length > MAX_DETAILS_BYTES) revert DetailsTooLong();
    }

    /// @dev An account's own key is always authoritative, so it is checked first. This matters on BNB Chain,
    ///      where wallets such as MetaMask upgrade ordinary accounts with EIP-7702 delegated code: such an account
    ///      has code, and a checker that goes straight to ERC-1271 for any account with code (as OpenZeppelin's
    ///      SignatureChecker does) would reject its owner's genuine signature. Found by our mainnet-fork test.
    function _isPayeeSignature(address payee, bytes32 digest, bytes calldata signature)
        private
        view
        returns (bool)
    {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err == ECDSA.RecoverError.NoError && recovered == payee) return true;
        return SignatureChecker.isValidERC1271SignatureNow(payee, digest, signature);
    }

    function _structHash(PotParams calldata p) private pure returns (bytes32) {
        return keccak256(
            abi.encode(
                CREATE_POT_TYPEHASH,
                p.payee,
                p.goal,
                p.deadline,
                p.salt,
                keccak256(bytes(p.title)),
                keccak256(bytes(p.details))
            )
        );
    }
}
