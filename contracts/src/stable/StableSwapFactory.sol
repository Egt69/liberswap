// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "./StableSwapPair.sol";

/// @notice Factory for two-token StableSwap pools. One pool per token pair.
/// Testnet only.
contract StableSwapFactory {
    mapping(address => mapping(address => address)) public getPair;
    address[] public allStablePairs;

    event PairCreated(address indexed token0, address indexed token1, address pair, uint256 pairCount);

    function createStablePair(address tokenA, address tokenB, uint256 amplification, uint256 feeBps)
        external
        returns (address pair)
    {
        require(tokenA != tokenB, "StableFactory: identical addresses");
        (address token0, address token1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        require(token0 != address(0), "StableFactory: zero address");
        require(getPair[token0][token1] == address(0), "StableFactory: pair exists");

        pair = address(new StableSwapPair());
        StableSwapPair(pair).initialize(token0, token1, amplification, feeBps);

        getPair[token0][token1] = pair;
        getPair[token1][token0] = pair;
        allStablePairs.push(pair);
        emit PairCreated(token0, token1, pair, allStablePairs.length);
    }

    function allStablePairsLength() external view returns (uint256) {
        return allStablePairs.length;
    }
}
