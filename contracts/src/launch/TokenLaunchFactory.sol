// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "../dex/interfaces/IUniswapV2Factory.sol";
import "../dex/interfaces/IUniswapV2Router02.sol";
import "./LaunchToken.sol";

/// @notice One-transaction token launch: deploy token, create pair, and seed liquidity.
/// The creator approves the quote token to this factory first.
/// Remaining token supply goes back to the creator in the same transaction.
/// Testnet only.
contract TokenLaunchFactory {
    using SafeERC20 for IERC20;

    struct LaunchParams {
        string name;
        string symbol;
        uint8 decimals;
        uint256 totalSupply;
        string logoUrl;
        string description;
        address quoteToken;
        uint256 tokenLiquidity;
        uint256 quoteLiquidity;
        uint256 tokenMinimum;
        uint256 quoteMinimum;
        bool renounceOwnership;
    }

    IUniswapV2Factory public immutable dexFactory;
    IUniswapV2Router02 public immutable router;

    address[] public launchedTokens;
    mapping(address => address) public lastLaunchedBy;

    event TokenLaunched(
        address indexed creator,
        address indexed token,
        address indexed pair,
        address quoteToken,
        uint256 totalSupply,
        uint256 tokenLiquidity,
        uint256 quoteLiquidity,
        bool renounced
    );

    constructor(address dexFactory_, address router_) {
        require(dexFactory_ != address(0), "LaunchFactory: zero factory");
        require(router_ != address(0), "LaunchFactory: zero router");
        dexFactory = IUniswapV2Factory(dexFactory_);
        router = IUniswapV2Router02(router_);
    }

    function launchedCount() external view returns (uint256) {
        return launchedTokens.length;
    }

    function launchToken(LaunchParams calldata params) external returns (address token, address pair) {
        _validate(params);

        token = address(
            new LaunchToken(
                params.name,
                params.symbol,
                params.decimals,
                params.totalSupply,
                params.logoUrl,
                params.description
            )
        );
        pair = dexFactory.createPair(token, params.quoteToken);

        _seedAndFinish(token, params);

        launchedTokens.push(token);
        lastLaunchedBy[msg.sender] = token;

        emit TokenLaunched(
            msg.sender,
            token,
            pair,
            params.quoteToken,
            params.totalSupply,
            params.tokenLiquidity,
            params.quoteLiquidity,
            params.renounceOwnership
        );
    }

    function _validate(LaunchParams calldata params) internal pure {
        require(bytes(params.name).length > 0, "LaunchFactory: empty name");
        require(bytes(params.symbol).length > 0, "LaunchFactory: empty symbol");
        require(params.decimals <= 36, "LaunchFactory: decimals too large");
        require(params.totalSupply > 0, "LaunchFactory: zero supply");
        require(params.quoteToken != address(0), "LaunchFactory: zero quote token");
        require(
            params.tokenLiquidity > 0 && params.tokenLiquidity <= params.totalSupply,
            "LaunchFactory: bad token liquidity"
        );
        require(params.quoteLiquidity > 0, "LaunchFactory: zero quote liquidity");
        require(params.tokenMinimum <= params.tokenLiquidity, "LaunchFactory: bad token minimum");
        require(params.quoteMinimum <= params.quoteLiquidity, "LaunchFactory: bad quote minimum");
    }

    function _seedAndFinish(address token, LaunchParams calldata params) internal {
        IERC20(params.quoteToken).safeTransferFrom(msg.sender, address(this), params.quoteLiquidity);
        IERC20(token).approve(address(router), params.tokenLiquidity);
        IERC20(params.quoteToken).approve(address(router), params.quoteLiquidity);

        router.addLiquidity(
            token,
            params.quoteToken,
            params.tokenLiquidity,
            params.quoteLiquidity,
            params.tokenMinimum,
            params.quoteMinimum,
            msg.sender,
            block.timestamp + 3600
        );

        uint256 remaining = params.totalSupply - params.tokenLiquidity;
        if (remaining > 0) {
            IERC20(token).transfer(msg.sender, remaining);
        }

        if (params.renounceOwnership) {
            LaunchToken(token).renounceOwnership();
        }
    }
}
