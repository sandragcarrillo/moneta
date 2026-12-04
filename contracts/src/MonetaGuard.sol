// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {_ZKNOX_NTTFW_vectorized} from "ETHFALCON/ZKNOX_NTT_falcon.sol";
import {_ZKNOX_NTT_Compact, _ZKNOX_NTT_Expand} from "ETHFALCON/ZKNOX_falcon_utils.sol";

/// @notice ZKNOX's on-chain Falcon-512 verifier (NIST Round 3, SHAKE256 hash-to-point).
interface IFalconVerifier {
    function verify(bytes memory h, bytes memory salt, uint256[] memory s2, uint256[] memory ntth)
        external
        pure
        returns (bool);
}

interface IOwnedVault {
    function owner() external view returns (address);
}

/// @title MonetaGuard
/// @notice A post-quantum owner for Moneta vaults. The owner enrolls a Falcon-512 public key, then hands
///         the vault's ownership to this guard. Day-to-day owner actions (approve or reject a queued trade,
///         move money between capital and budget) still need only the owner's wallet. Anything that can move
///         funds out or change who controls the vault needs the wallet AND a Falcon signature. If the wallet
///         key is ever broken, by a quantum computer or a leak, the Falcon key alone can hand the seat to a
///         new wallet.
/// @dev Experimental: the Falcon verifier is ZKNOX's ETHFALCON, which is not audited.
contract MonetaGuard {
    uint256 internal constant Q = 12289;
    bytes32 public constant DOMAIN = keccak256("moneta.guard.v1");

    // Selectors of MonetaVault's owner functions that need only the wallet.
    bytes4 internal constant APPROVE_TRADE = bytes4(keccak256("approveTrade(uint256)"));
    bytes4 internal constant REJECT_TRADE = bytes4(keccak256("rejectTrade(uint256)"));
    bytes4 internal constant ALLOCATE_BUDGET = bytes4(keccak256("allocateBudget(uint256)"));
    bytes4 internal constant RELEASE_BUDGET = bytes4(keccak256("releaseBudget(uint256)"));

    IFalconVerifier public immutable falcon;

    struct Seat {
        address owner; // the wallet that sits in the vault's owner seat
        uint64 nonce; // increments with every Falcon-signed action
    }

    mapping(address vault => Seat) public seats;
    mapping(address vault => uint256[]) internal keys; // Falcon public key, NTT domain, compacted (32 words)

    event Enrolled(address indexed vault, address indexed owner, bytes32 keyHash);
    event Executed(address indexed vault, bytes4 indexed selector, bool postQuantum, uint64 nonce);
    event SeatMoved(address indexed vault, address indexed from, address indexed to);

    error NotVaultOwner();
    error NotSeatOwner();
    error NotEnrolled();
    error BadKey();
    error NeedsFalcon(bytes4 selector);
    error BadFalconSignature();
    error CallFailed(bytes reason);

    constructor(IFalconVerifier _falcon) {
        falcon = _falcon;
    }

    /// @notice Register the Falcon key for `vault`. Call it from the vault's current owner, before
    ///         `vault.setOwner(guard)`. Re-enrolling replaces the key; once the guard owns the vault,
    ///         that needs a Falcon signature from the old key (see `rotateKey`).
    /// @param h the public key polynomial h, 512 coefficients mod q, compacted 16 per word (32 words)
    function enroll(address vault, uint256[] calldata h) external {
        if (IOwnedVault(vault).owner() != msg.sender) revert NotVaultOwner();
        _setKey(vault, h);
        seats[vault].owner = msg.sender;
        emit Enrolled(vault, msg.sender, keccak256(abi.encode(keys[vault])));
    }

    /// @notice Wallet-only owner actions: approve or reject a queued trade, fund or release the budget.
    function execute(address vault, bytes calldata data) external returns (bytes memory) {
        Seat storage s = _seat(vault);
        if (msg.sender != s.owner) revert NotSeatOwner();
        bytes4 sel = bytes4(data[:4]);
        if (!isWalletOnly(sel)) revert NeedsFalcon(sel);
        emit Executed(vault, sel, false, s.nonce);
        return _call(vault, data);
    }

    /// @notice Critical owner actions (withdraw, limits, agent, owner): wallet plus Falcon signature over
    ///         `message(vault, data)`.
    function executePQ(address vault, bytes calldata data, bytes calldata salt, uint256[] calldata s2)
        external
        returns (bytes memory)
    {
        Seat storage s = _seat(vault);
        if (msg.sender != s.owner) revert NotSeatOwner();
        _checkFalcon(vault, message(vault, data), salt, s2);
        emit Executed(vault, bytes4(data[:4]), true, s.nonce - 1);
        return _call(vault, data);
    }

    /// @notice Recovery: the Falcon key alone moves the seat to a new wallet. Anyone may submit it.
    function moveSeat(address vault, address newOwner, bytes calldata salt, uint256[] calldata s2) external {
        Seat storage s = _seat(vault);
        _checkFalcon(vault, seatMessage(vault, newOwner), salt, s2);
        emit SeatMoved(vault, s.owner, newOwner);
        s.owner = newOwner;
    }

    /// @notice Replace the Falcon key, signed by the current one.
    function rotateKey(address vault, uint256[] calldata h, bytes calldata salt, uint256[] calldata s2) external {
        Seat storage s = _seat(vault);
        if (msg.sender != s.owner) revert NotSeatOwner();
        _checkFalcon(vault, keyMessage(vault, h), salt, s2);
        _setKey(vault, h);
        emit Enrolled(vault, s.owner, keccak256(abi.encode(keys[vault])));
    }

    // ---- what gets signed: always domain, chain, guard, vault and nonce, so nothing replays

    function message(address vault, bytes calldata data) public view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(DOMAIN, "execute", block.chainid, address(this), vault, seats[vault].nonce, keccak256(data))));
    }

    function seatMessage(address vault, address newOwner) public view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(DOMAIN, "moveSeat", block.chainid, address(this), vault, seats[vault].nonce, newOwner)));
    }

    function keyMessage(address vault, uint256[] calldata h) public view returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(DOMAIN, "rotateKey", block.chainid, address(this), vault, seats[vault].nonce, keccak256(abi.encode(h)))));
    }

    function isWalletOnly(bytes4 sel) public pure returns (bool) {
        return sel == APPROVE_TRADE || sel == REJECT_TRADE || sel == ALLOCATE_BUDGET || sel == RELEASE_BUDGET;
    }

    function keyOf(address vault) external view returns (uint256[] memory) {
        return keys[vault];
    }

    // ---- internals

    function _seat(address vault) internal view returns (Seat storage s) {
        s = seats[vault];
        if (s.owner == address(0)) revert NotEnrolled();
    }

    function _setKey(address vault, uint256[] calldata h) internal {
        if (h.length != 32) revert BadKey();
        uint256[] memory coeffs = _ZKNOX_NTT_Expand(h);
        for (uint256 i = 0; i < 512; i++) {
            if (coeffs[i] >= Q) revert BadKey();
        }
        keys[vault] = _ZKNOX_NTT_Compact(_ZKNOX_NTTFW_vectorized(coeffs));
    }

    function _checkFalcon(address vault, bytes memory m, bytes calldata salt, uint256[] calldata s2) internal {
        if (!falcon.verify(m, salt, s2, keys[vault])) revert BadFalconSignature();
        seats[vault].nonce++;
    }

    function _call(address vault, bytes calldata data) internal returns (bytes memory out) {
        bool ok;
        (ok, out) = vault.call(data);
        if (!ok) revert CallFailed(out);
    }
}
