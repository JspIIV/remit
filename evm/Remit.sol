// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// The parts of Uniswap's Permit2 that Remit uses. Permit2 itself is Uniswap's own, at its canonical address.
interface IPermit2 {
    struct TokenPermissions {
        address token;
        uint256 amount;
    }

    struct PermitTransferFrom {
        TokenPermissions permitted;
        uint256 nonce;
        uint256 deadline;
    }

    struct SignatureTransferDetails {
        address to;
        uint256 requestedAmount;
    }

    function permitWitnessTransferFrom(
        PermitTransferFrom calldata permit,
        SignatureTransferDetails calldata transferDetails,
        address owner,
        bytes32 witness,
        string calldata witnessTypeString,
        bytes calldata signature
    ) external;

    function DOMAIN_SEPARATOR() external view returns (bytes32);

    function nonceBitmap(address owner, uint256 wordPos) external view returns (uint256);
}

/**
 * @title Remit: pay on proof, with nothing locked.
 * @notice A payer promises a payee an amount once a condition, checked against a public source, is met by a due
 * date. Nothing is locked: the payer signs one Permit2 transfer whose witness is the promise itself, so the payee,
 * the condition, the source and the due date are fixed by the payer's own signature. Internet Court, a GenLayer
 * Intelligent Contract, reads the source and rules; its verdict reaches this contract from the court's own address on
 * finality. On MET, Remit asks Permit2 to move the money straight from the payer to the payee. On NOT_MET (only after
 * the due date), nothing moves and the permit simply expires.
 *
 * The payer keeps the money until the ruling, so the payer can also walk away: revoke the Permit2 allowance or the
 * nonce. Remit records that in the open as DEFAULTED, next to the court's ruling that the condition was met.
 */
contract Remit {
    IPermit2 public constant PERMIT2 = IPermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);

    /// Permit2's witness type string: the Promise type, then the types it references, sorted.
    string public constant WITNESS_TYPE =
        "Promise witness)Promise(address payee,string condition,string source,uint256 due)TokenPermissions(address token,uint256 amount)";
    bytes32 public constant PROMISE_TYPEHASH = keccak256("Promise(address payee,string condition,string source,uint256 due)");
    bytes32 public constant TOKEN_PERMISSIONS_TYPEHASH = keccak256("TokenPermissions(address token,uint256 amount)");
    bytes32 public constant PERMIT_WITNESS_TYPEHASH = keccak256(
        abi.encodePacked("PermitWitnessTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline,", WITNESS_TYPE)
    );

    uint8 public constant OPEN = 1;
    uint8 public constant PAID = 2;
    uint8 public constant NOT_MET = 3;
    uint8 public constant DEFAULTED = 4;
    uint8 public constant MET = 1; // the court's verdicts
    uint8 public constant UNMET = 2;

    uint256 public constant MAX_CONDITION = 1500;
    uint256 public constant MAX_SOURCE = 300;
    uint256 public constant SETTLE_WINDOW = 1 days; // the permit must outlive the due date by at least this

    struct Case {
        address payer;
        address payee;
        address token;
        uint256 amount;
        uint256 nonce;
        uint256 deadline;
        uint64 due;
        uint64 openedAt;
        uint8 status;
    }

    address public immutable deployer;
    address public court;

    mapping(bytes32 => Case) private cases;
    mapping(bytes32 => string) private conditions;
    mapping(bytes32 => string) private sources;
    mapping(bytes32 => bytes) private signatures;
    mapping(bytes32 => bytes32) public reasons;
    bytes32[] private caseIds;

    event CourtSet(address court);
    event Opened(bytes32 indexed id, address indexed payer, address indexed payee, address token, uint256 amount, uint64 due);
    event Settled(bytes32 indexed id, uint8 status, bytes32 reason);

    error NotDeployer();
    error CourtAlreadySet();
    error NotCourt();
    error TooLong();
    error BadTiming();
    error BadSignature();
    error NonceUsed();
    error AlreadyOpen();
    error UnknownCase();
    error NotOpen();
    error BadVerdict();

    constructor() {
        deployer = msg.sender;
    }

    function setCourt(address court_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (court != address(0)) revert CourtAlreadySet();
        court = court_;
        emit CourtSet(court_);
    }

    /// The witness the payer signed: the promise itself.
    function witnessOf(address payee, string memory condition, string memory source, uint256 due) public pure returns (bytes32) {
        return keccak256(abi.encode(PROMISE_TYPEHASH, payee, keccak256(bytes(condition)), keccak256(bytes(source)), due));
    }

    /// The EIP-712 digest Permit2 will check for this promise, with Remit as the spender.
    function digestOf(address token, uint256 amount, uint256 nonce, uint256 deadline, bytes32 witness) public view returns (bytes32) {
        bytes32 tokenHash = keccak256(abi.encode(TOKEN_PERMISSIONS_TYPEHASH, token, amount));
        bytes32 dataHash = keccak256(abi.encode(PERMIT_WITNESS_TYPEHASH, tokenHash, address(this), nonce, deadline, witness));
        return keccak256(abi.encodePacked("\x19\x01", PERMIT2.DOMAIN_SEPARATOR(), dataHash));
    }

    /**
     * @notice Open a promise the payer signed. Open to anybody: the signature is checked here, so only a real promise
     * can be opened, and only once.
     */
    function open(
        address token,
        uint256 amount,
        uint256 nonce,
        uint256 deadline,
        address payer,
        address payee,
        string calldata condition,
        string calldata source,
        uint64 due,
        bytes calldata signature
    ) external returns (bytes32 id) {
        if (bytes(condition).length == 0 || bytes(condition).length > MAX_CONDITION || bytes(source).length > MAX_SOURCE) revert TooLong();
        if (due <= block.timestamp || deadline < uint256(due) + SETTLE_WINDOW || deadline > uint256(due) + 30 days) revert BadTiming();
        bytes32 witness = witnessOf(payee, condition, source, due);
        if (_recover(digestOf(token, amount, nonce, deadline, witness), signature) != payer || payer == address(0)) revert BadSignature();
        if ((PERMIT2.nonceBitmap(payer, nonce >> 8) >> (nonce & 0xff)) & 1 == 1) revert NonceUsed();
        id = keccak256(abi.encode(payer, nonce));
        if (cases[id].status != 0) revert AlreadyOpen();
        cases[id] = Case(payer, payee, token, amount, nonce, deadline, due, uint64(block.timestamp), OPEN);
        conditions[id] = condition;
        sources[id] = source;
        signatures[id] = signature;
        caseIds.push(id);
        emit Opened(id, payer, payee, token, amount, due);
    }

    /// The court's verdict, from its own address only, once. MET moves the money through Permit2; UNMET closes the case.
    function settle(bytes32 id, uint8 verdict, bytes32 reason) external {
        if (msg.sender != court) revert NotCourt();
        Case storage c = cases[id];
        if (c.status == 0) revert UnknownCase();
        if (c.status != OPEN) revert NotOpen();
        if (verdict != MET && verdict != UNMET) revert BadVerdict();
        reasons[id] = reason;
        if (verdict == UNMET) {
            c.status = NOT_MET;
        } else {
            IPermit2.PermitTransferFrom memory permit =
                IPermit2.PermitTransferFrom(IPermit2.TokenPermissions(c.token, c.amount), c.nonce, c.deadline);
            try PERMIT2.permitWitnessTransferFrom(
                permit,
                IPermit2.SignatureTransferDetails(c.payee, c.amount),
                c.payer,
                witnessOf(c.payee, conditions[id], sources[id], c.due),
                WITNESS_TYPE,
                signatures[id]
            ) {
                c.status = PAID;
            } catch {
                c.status = DEFAULTED; // the payer revoked the allowance or the nonce, or no longer holds the money
            }
        }
        emit Settled(id, c.status, reason);
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(digest, v, r, s);
    }

    // ------------------------------------------------------------------ reads (flat, so the court can decode them)

    function caseCore(bytes32 id)
        external
        view
        returns (address payer, address payee, address token, uint256 amount, uint256 nonce, uint256 deadline, uint64 due, uint64 openedAt, uint8 status)
    {
        Case storage c = cases[id];
        return (c.payer, c.payee, c.token, c.amount, c.nonce, c.deadline, c.due, c.openedAt, c.status);
    }

    function caseCondition(bytes32 id) external view returns (string memory) {
        return conditions[id];
    }

    function caseSource(bytes32 id) external view returns (string memory) {
        return sources[id];
    }

    function caseCount() external view returns (uint256) {
        return caseIds.length;
    }

    function caseAt(uint256 i) external view returns (bytes32) {
        return caseIds[i];
    }
}
