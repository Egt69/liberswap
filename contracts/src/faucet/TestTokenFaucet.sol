// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Testnet-only faucet for the demo ERC20 tokens.
/// Each wallet can claim each supported token once every six hours.
/// Funded by the deployer at deployment time. Testnet only, no real value.
contract TestTokenFaucet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant CLAIM_INTERVAL = 6 hours;

    address[] private _tokens;
    mapping(address => uint256) public claimAmount;
    mapping(address => mapping(address => uint256)) public lastClaim;

    event Claimed(address indexed user, address indexed token, uint256 amount);

    constructor(address[] memory tokens_, uint256[] memory amounts_) {
        require(tokens_.length > 0 && tokens_.length == amounts_.length, "Faucet: bad arrays");
        for (uint256 i = 0; i < tokens_.length; i++) {
            require(tokens_[i] != address(0), "Faucet: zero token");
            require(amounts_[i] > 0, "Faucet: zero amount");
            _tokens.push(tokens_[i]);
            claimAmount[tokens_[i]] = amounts_[i];
        }
    }

    function supportedTokens() external view returns (address[] memory) {
        return _tokens;
    }

    /// @notice Unix timestamp when the wallet can claim this token again (0 = never claimed).
    function nextClaimAt(address token, address user) external view returns (uint256) {
        uint256 last = lastClaim[token][user];
        return last == 0 ? 0 : last + CLAIM_INTERVAL;
    }

    function canClaim(address token, address user) public view returns (bool) {
        if (claimAmount[token] == 0) return false;
        uint256 last = lastClaim[token][user];
        return last == 0 || block.timestamp >= last + CLAIM_INTERVAL;
    }

    function claim(address token) external nonReentrant {
        _claim(token);
    }

    function claimAll() external nonReentrant {
        uint256 claimedNow = 0;
        for (uint256 i = 0; i < _tokens.length; i++) {
            address token = _tokens[i];
            if (canClaim(token, msg.sender)) {
                _claim(token);
                claimedNow++;
            }
        }
        require(claimedNow > 0, "Faucet: nothing to claim");
    }

    function _claim(address token) internal {
        uint256 amount = claimAmount[token];
        require(amount > 0, "Faucet: token not supported");
        require(canClaim(token, msg.sender), "Faucet: cooldown active");
        lastClaim[token][msg.sender] = block.timestamp;
        emit Claimed(msg.sender, token, amount);
        IERC20(token).safeTransfer(msg.sender, amount);
    }
}
