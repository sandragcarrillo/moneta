// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// Minimal stand-in for the ERC-8004 IdentityRegistry: ids start at 0, minted with _safeMint to the caller.
contract MockIdentityRegistry is ERC721("Agent", "AGENT") {
    uint256 internal _lastId;
    mapping(uint256 => string) public uri;

    function register(string memory agentURI) external returns (uint256 agentId) {
        agentId = _lastId++;
        _safeMint(msg.sender, agentId);
        uri[agentId] = agentURI;
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        require(_isAuthorized(ownerOf(agentId), msg.sender, agentId), "not authorized");
        uri[agentId] = newURI;
    }
}
