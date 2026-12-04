// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {ZKNOX_falcon} from "ETHFALCON/ZKNOX_falcon.sol";
import {MonetaGuard, IFalconVerifier} from "../src/MonetaGuard.sol";

/// The owner surface of MonetaVault that the guard touches.
contract OwnedVaultMock {
    address public owner;
    uint256 public withdrawn;
    uint256 public approved;

    constructor(address o) {
        owner = o;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    function setOwner(address o) external onlyOwner {
        owner = o;
    }

    function withdraw(address, address, uint256 amount) external onlyOwner {
        withdrawn += amount;
    }

    function approveTrade(uint256 id) external onlyOwner returns (uint256) {
        approved = id;
        return id;
    }
}

/// Signatures come from agent/src/pq-fixture.ts (noble Falcon-512), checked by ZKNOX's verifier.
contract MonetaGuardTest is Test {
    address constant GUARD = address(0xbeef);
    address constant VAULT = address(0xcafe);
    address constant OWNER = address(0xa11);
    address constant NEW_OWNER = address(0xb0b);

    MonetaGuard guard;
    OwnedVaultMock vault;
    uint256[] h;
    bytes withdrawCall;
    bytes execSalt;
    uint256[] execS2;
    bytes seatSalt;
    uint256[] seatS2;

    function setUp() public {
        vm.chainId(31337);
        string memory json = vm.readFile("test/fixtures/falcon.json");
        h = vm.parseJsonUintArray(json, ".h");
        withdrawCall = vm.parseJsonBytes(json, ".withdraw");
        execSalt = vm.parseJsonBytes(json, ".execSalt");
        execS2 = vm.parseJsonUintArray(json, ".execS2");
        seatSalt = vm.parseJsonBytes(json, ".seatSalt");
        seatS2 = vm.parseJsonUintArray(json, ".seatS2");

        ZKNOX_falcon falcon = new ZKNOX_falcon();
        deployCodeTo("MonetaGuard.sol:MonetaGuard", abi.encode(IFalconVerifier(address(falcon))), GUARD);
        deployCodeTo("MonetaGuard.t.sol:OwnedVaultMock", abi.encode(OWNER), VAULT);
        guard = MonetaGuard(GUARD);
        vault = OwnedVaultMock(VAULT);

        vm.startPrank(OWNER);
        guard.enroll(VAULT, h);
        vault.setOwner(GUARD);
        vm.stopPrank();
    }

    function test_enrollOnlyByVaultOwner() public {
        vm.expectRevert(MonetaGuard.NotVaultOwner.selector);
        vm.prank(OWNER);
        guard.enroll(VAULT, h); // the guard owns the vault now
    }

    function test_walletOnlyActionsNeedNoFalcon() public {
        vm.prank(OWNER);
        guard.execute(VAULT, abi.encodeWithSignature("approveTrade(uint256)", 7));
        assertEq(vault.approved(), 7);
    }

    function test_criticalActionRefusedWithoutFalcon() public {
        vm.expectRevert(abi.encodeWithSelector(MonetaGuard.NeedsFalcon.selector, bytes4(keccak256("withdraw(address,address,uint256)"))));
        vm.prank(OWNER);
        guard.execute(VAULT, withdrawCall);
    }

    function test_withdrawWithFalcon() public {
        vm.prank(OWNER);
        uint256 g = gasleft();
        guard.executePQ(VAULT, withdrawCall, execSalt, execS2);
        emit log_named_uint("executePQ gas", g - gasleft());
        assertEq(vault.withdrawn(), 1000);
        (, uint64 nonce) = guard.seats(VAULT);
        assertEq(nonce, 1);
    }

    function test_signatureDoesNotReplay() public {
        vm.startPrank(OWNER);
        guard.executePQ(VAULT, withdrawCall, execSalt, execS2);
        vm.expectRevert(MonetaGuard.BadFalconSignature.selector);
        guard.executePQ(VAULT, withdrawCall, execSalt, execS2);
        vm.stopPrank();
    }

    function test_signatureBoundToCalldata() public {
        bytes memory more = abi.encodeWithSignature("withdraw(address,address,uint256)", address(0x1234), OWNER, 999_999);
        vm.expectRevert(MonetaGuard.BadFalconSignature.selector);
        vm.prank(OWNER);
        guard.executePQ(VAULT, more, execSalt, execS2);
    }

    function test_falconNeedsTheWalletToo() public {
        vm.expectRevert(MonetaGuard.NotSeatOwner.selector);
        vm.prank(address(0xbad));
        guard.executePQ(VAULT, withdrawCall, execSalt, execS2);
    }

    function test_falconKeyRecoversTheSeat() public {
        vm.prank(OWNER);
        guard.executePQ(VAULT, withdrawCall, execSalt, execS2); // nonce 0 -> 1
        vm.prank(address(0xdead)); // anyone can relay it; only the Falcon key decides
        guard.moveSeat(VAULT, NEW_OWNER, seatSalt, seatS2);
        (address o,) = guard.seats(VAULT);
        assertEq(o, NEW_OWNER);
        vm.prank(NEW_OWNER);
        guard.execute(VAULT, abi.encodeWithSignature("approveTrade(uint256)", 3));
        assertEq(vault.approved(), 3);
    }
}
