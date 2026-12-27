// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {SlipForwarder} from "./SlipForwarder.sol";

/// @title Pot
/// @notice One cause, one pot: people chip in toward a goal before a deadline. If the goal is met, the money can
///         only go to the payee who signed the pot. If it isn't, every contribution can go home.
/// @dev Deployed by {PotFactory} as an EIP-1167 clone. Nobody can change the payee, goal or deadline afterwards,
///      and there is no owner or admin.
///
///      Contributions never carry a name. Each one is credited to a *return slip*: a one-time key generated in
///      the contributor's browser. The slip's address is all the pot ever knows. Money for a slip arrives at the
///      slip's own forwarder (see {forwarderOf}) and is moved in by {sweep}, which anyone may call.
///
///      Money counts toward the goal only while the pot is {Status.Open}. Anything that arrives later (after the
///      deadline, after the goal is met, or after release) is "late": it never goes to the payee and its slip
///      can always take it back.
///
///      Refunds are authorised by the slip's EIP-712 signature, which fixes the destination (a 1Click deposit
///      address that swaps back to the contributor's fresh shielded ZEC address), the exact amount, a nonce and
///      an expiry. A relayer can deliver the signature and pay the gas, but can't change where the money goes.
contract Pot is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Where a pot is in its life.
    /// @dev Open: taking contributions. GoalMet: enough raised, waiting for anyone to call {release}.
    ///      Released: the payee has been paid. Failed: the deadline passed short of the goal, so refunds are open.
    enum Status {
        Open,
        GoalMet,
        Released,
        Failed
    }

    /// @notice What a ledger line records.
    /// @dev Contribution: counted toward the goal. LateArrival: arrived after the pot stopped taking money, so it
    ///      is refundable. Refund: paid back to a slip. Release: paid to the payee.
    enum EntryKind {
        Contribution,
        LateArrival,
        Refund,
        Release
    }

    /// @notice One line of the pot's public ledger. There is deliberately no name or address in it.
    struct LedgerEntry {
        EntryKind kind;
        uint64 time;
        uint128 amount;
    }

    /// @notice Everything the app needs about a pot, in one call.
    struct Summary {
        address token;
        address payee;
        uint256 goal;
        uint64 deadline;
        uint64 createdAt;
        string title;
        string details;
        Status status;
        uint256 raised;
        uint256 contributionCount;
        uint256 refundedTotal;
        uint256 lateOutstanding;
        uint256 balance;
        uint256 ledgerLength;
    }

    /// @notice EIP-712 type of a refund authorisation, signed by the slip's key.
    bytes32 public constant REFUND_TYPEHASH =
        keccak256("Refund(address slip,address to,uint256 amount,uint256 nonce,uint256 expiry)");

    /// @notice The factory allowed to initialise clones of this implementation.
    address public immutable FACTORY;
    /// @notice The forwarder implementation each slip's forwarder is cloned from.
    address public immutable FORWARDER_IMPLEMENTATION;

    /// @notice The token held (USDT on BNB Chain).
    IERC20 public token;
    /// @notice The only address a release can pay. It signed the pot's creation.
    address public payee;
    /// @notice Contributions count toward the goal only before this time (unix seconds).
    uint64 public deadline;
    /// @notice When the pot was created (unix seconds).
    uint64 public createdAt;
    /// @notice True once the payee has been paid.
    bool public released;
    /// @notice The amount that must be raised before the payee can be paid.
    uint256 public goal;
    /// @notice Total counted toward the goal. Never decreases, so the outcome can't flip after the deadline.
    uint256 public raised;
    /// @notice Number of contributions counted toward the goal. It counts money, not people.
    uint256 public contributionCount;
    /// @notice Total paid back to slips, counted and late together.
    uint256 public refundedTotal;
    /// @notice Late money still waiting to be refunded.
    uint256 public lateOutstanding;
    /// @notice The cause, in the payee's signed words. Stored on-chain so anyone can read it without our app.
    string public title;
    /// @notice A longer description, also signed by the payee.
    string public details;

    LedgerEntry[] private _ledger;

    /// @notice Money a slip contributed while the pot was open.
    mapping(address slip => uint256) public credited;
    /// @notice Money that arrived for a slip after the pot stopped taking contributions.
    mapping(address slip => uint256) public late;
    /// @notice Refund nonce per slip; each refund uses the current value and increments it.
    mapping(address slip => uint256) public nonces;

    event Swept(address indexed slip, address indexed forwarder, uint256 amount, bool counted);
    event Released(address indexed payee, uint256 amount);
    event Refunded(address indexed slip, address indexed to, uint256 amount, uint256 nonce);

    error OnlyFactory();
    error AlreadyInitialized();
    error ZeroAddress();
    error NothingToSweep();
    error AlreadyReleased();
    error GoalNotMet();
    error SignatureExpired();
    error InvalidSignature();
    error NothingToRefund();
    error AmountExceedsRefundable(uint256 refundable);

    /// @param forwarderImplementation The {SlipForwarder} implementation, deployed by the factory.
    constructor(address forwarderImplementation) EIP712("Enough of Us", "1") {
        if (forwarderImplementation == address(0)) revert ZeroAddress();
        FACTORY = msg.sender;
        FORWARDER_IMPLEMENTATION = forwarderImplementation;
        // Lock the implementation: clones start with empty storage and are initialised by the factory.
        token = IERC20(address(0xdead));
    }

    /// @notice Sets a new clone's terms. Callable once, by the factory, in the transaction that deploys it.
    function initialize(
        IERC20 token_,
        address payee_,
        uint256 goal_,
        uint64 deadline_,
        string calldata title_,
        string calldata details_
    ) external {
        if (msg.sender != FACTORY) revert OnlyFactory();
        if (address(token) != address(0)) revert AlreadyInitialized();
        if (address(token_) == address(0) || payee_ == address(0)) revert ZeroAddress();
        token = token_;
        payee = payee_;
        goal = goal_;
        deadline = deadline_;
        // A uint64 of seconds lasts until the year 584,554,051,223.
        // forge-lint: disable-next-line(unsafe-typecast)
        createdAt = uint64(block.timestamp);
        title = title_;
        details = details_;
    }

    // ---------------------------------------------------------------------------------------------------------
    // Actions (all permissionless; none needs to know who anyone is)
    // ---------------------------------------------------------------------------------------------------------

    /// @notice Moves whatever has arrived at `slip`'s forwarder into the pot and credits it to `slip`.
    /// @dev Deploys the forwarder on first use. Counts toward the goal only while the pot is open; otherwise the
    ///      money is recorded as late and stays refundable to the slip.
    /// @return amount The amount moved in.
    /// @return counted Whether it counted toward the goal.
    function sweep(address slip) external nonReentrant returns (uint256 amount, bool counted) {
        if (slip == address(0)) revert ZeroAddress();
        bytes32 salt = _forwarderSalt(slip);
        address forwarder = Clones.predictDeterministicAddress(FORWARDER_IMPLEMENTATION, salt);
        if (forwarder.code.length == 0) {
            Clones.cloneDeterministic(FORWARDER_IMPLEMENTATION, salt);
            SlipForwarder(forwarder).initialize();
        }

        IERC20 token_ = token;
        uint256 balanceBefore = token_.balanceOf(address(this));
        // The pot measures its own balance change instead of trusting flush()'s return value, so a token that
        // takes a fee on transfer could never inflate a slip's credit.
        // forge-lint: disable-next-line(unused-return)
        SlipForwarder(forwarder).flush(token_);
        amount = token_.balanceOf(address(this)) - balanceBefore;
        if (amount == 0) revert NothingToSweep();

        counted = status() == Status.Open;
        if (counted) {
            credited[slip] += amount;
            raised += amount;
            ++contributionCount;
        } else {
            late[slip] += amount;
            lateOutstanding += amount;
        }
        _record(counted ? EntryKind.Contribution : EntryKind.LateArrival, amount);
        // The amount is only known after the flush; sweep is nonReentrant and the forwarder is our own code.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Swept(slip, forwarder, amount, counted);
    }

    /// @notice Pays everything counted toward the goal to the payee. Anyone can call it once the goal is met.
    /// @return amount The amount paid.
    function release() external nonReentrant returns (uint256 amount) {
        if (released) revert AlreadyReleased();
        if (raised < goal) revert GoalNotMet();
        released = true;
        amount = raised;
        _record(EntryKind.Release, amount);
        emit Released(payee, amount);
        token.safeTransfer(payee, amount);
    }

    /// @notice Sends exactly the amount a slip's key signed for to the address it signed for.
    /// @dev The nonce and the expiry mean a signature works once, for one destination and one amount. `amount` may
    ///      be less than {refundable}: slip addresses are public, so if it had to match exactly, anyone could block
    ///      a refund for a fraction of a cent by sending dust to the slip just before it lands.
    /// @param slip The slip's address (the public half of its one-time key).
    /// @param to Where the money goes: a 1Click deposit address that swaps it back to shielded ZEC.
    /// @param amount How much to send, at most {refundable}. Anything left stays refundable to the slip.
    /// @param expiry Unix time after which the signature is void (1Click deposit addresses expire too).
    /// @param signature The slip key's EIP-712 signature over {REFUND_TYPEHASH}.
    function refund(address slip, address to, uint256 amount, uint256 expiry, bytes calldata signature)
        external
        nonReentrant
    {
        if (to == address(0)) revert ZeroAddress();
        // Deadlines and expiries are minutes to days long; validator clock skew is seconds.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp > expiry) revert SignatureExpired();
        uint256 nonce = nonces[slip];
        if (ECDSA.recover(refundDigest(slip, to, amount, nonce, expiry), signature) != slip) {
            revert InvalidSignature();
        }
        uint256 owed = refundable(slip);
        if (owed == 0 || amount == 0) revert NothingToRefund();
        if (amount > owed) revert AmountExceedsRefundable(owed);

        nonces[slip] = nonce + 1;
        uint256 fromLate = Math.min(amount, late[slip]);
        if (fromLate != 0) {
            late[slip] -= fromLate;
            lateOutstanding -= fromLate;
        }
        // Anything beyond the late part is counted money. {refundable} includes it only once the pot has failed, so
        // `amount <= owed` guarantees this never touches money that is, or could still be, the payee's.
        uint256 fromCounted = amount - fromLate;
        if (fromCounted != 0) credited[slip] -= fromCounted;
        refundedTotal += amount;
        _record(EntryKind.Refund, amount);

        emit Refunded(slip, to, amount, nonce);
        token.safeTransfer(to, amount);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------------------

    /// @notice The pot's current status.
    function status() public view returns (Status) {
        if (released) return Status.Released;
        if (raised >= goal) return Status.GoalMet;
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= deadline) return Status.Failed;
        return Status.Open;
    }

    /// @notice What `slip` can take back right now.
    function refundable(address slip) public view returns (uint256 amount) {
        amount = late[slip];
        if (status() == Status.Failed) amount += credited[slip];
    }

    /// @notice The address where 1Click should deliver `slip`'s contribution. It needs no code to receive USDT.
    function forwarderOf(address slip) external view returns (address) {
        return Clones.predictDeterministicAddress(FORWARDER_IMPLEMENTATION, _forwarderSalt(slip));
    }

    /// @notice The EIP-712 digest a slip signs to authorise a refund.
    function refundDigest(address slip, address to, uint256 amount, uint256 nonce, uint256 expiry)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(REFUND_TYPEHASH, slip, to, amount, nonce, expiry)));
    }

    /// @notice Number of ledger lines.
    function ledgerLength() external view returns (uint256) {
        return _ledger.length;
    }

    /// @notice A page of the ledger, oldest first.
    function ledger(uint256 offset, uint256 limit) external view returns (LedgerEntry[] memory page) {
        uint256 total = _ledger.length;
        if (offset >= total) return new LedgerEntry[](0);
        uint256 end = offset + limit > total ? total : offset + limit;
        page = new LedgerEntry[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = _ledger[i];
        }
    }

    /// @notice Everything the app shows about this pot, in one call.
    function summary() external view returns (Summary memory s) {
        s = Summary({
            token: address(token),
            payee: payee,
            goal: goal,
            deadline: deadline,
            createdAt: createdAt,
            title: title,
            details: details,
            status: status(),
            raised: raised,
            contributionCount: contributionCount,
            refundedTotal: refundedTotal,
            lateOutstanding: lateOutstanding,
            balance: token.balanceOf(address(this)),
            ledgerLength: _ledger.length
        });
    }

    function _record(EntryKind kind, uint256 amount) private {
        // USDT's total supply is far below 2^128 units and a uint64 of seconds never runs out, so neither cast
        // can truncate a real value.
        // forge-lint: disable-next-line(unsafe-typecast)
        _ledger.push(LedgerEntry({kind: kind, time: uint64(block.timestamp), amount: uint128(amount)}));
    }

    function _forwarderSalt(address slip) private pure returns (bytes32) {
        return bytes32(uint256(uint160(slip)));
    }
}
