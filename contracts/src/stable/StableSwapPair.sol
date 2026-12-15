// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Two-token StableSwap pool with a Curve-style invariant.
/// Both tokens must have the same decimals in this version.
/// LP token is ERC20Permit ("Pons Stable LP", PSLP).
/// Events intentionally mirror Uniswap V2 Pair events so the indexer can track reserves and swaps.
/// Testnet only.
contract StableSwapPair is ERC20Permit, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MINIMUM_LIQUIDITY = 1000;
    uint256 public constant FEE_DENOMINATOR = 10000;

    address public factory;
    address public token0;
    address public token1;

    uint256 public reserve0;
    uint256 public reserve1;
    uint256 public amplification;
    uint256 public feeBps;

    bool private _initialized;

    event Mint(address indexed sender, uint256 amount0, uint256 amount1);
    event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to);
    event Swap(
        address indexed sender,
        uint256 amount0In,
        uint256 amount1In,
        uint256 amount0Out,
        uint256 amount1Out,
        address indexed to
    );
    event Sync(uint112 reserve0, uint112 reserve1);

    constructor() ERC20("Pons Stable LP", "PSLP") ERC20Permit("Pons Stable LP") {
        factory = msg.sender;
    }

    function initialize(address _token0, address _token1, uint256 _amplification, uint256 _feeBps) external {
        require(!_initialized, "StableSwap: already initialized");
        require(msg.sender == factory, "StableSwap: forbidden");
        require(_token0 != address(0) && _token1 != address(0) && _token0 != _token1, "StableSwap: bad tokens");
        require(_amplification >= 1 && _amplification <= 10000, "StableSwap: bad amplification");
        require(_feeBps <= 1000, "StableSwap: bad fee");
        require(
            IERC20Metadata(_token0).decimals() == IERC20Metadata(_token1).decimals(),
            "StableSwap: decimals mismatch"
        );
        _initialized = true;
        token0 = _token0;
        token1 = _token1;
        amplification = _amplification;
        feeBps = _feeBps;
    }

    function getReserves() external view returns (uint256, uint256) {
        return (reserve0, reserve1);
    }

    function getD(uint256 x, uint256 y) public view returns (uint256) {
        return _getD(x, y, amplification);
    }

    function getY(uint256 x, uint256 d) public view returns (uint256) {
        return _getY(x, d, amplification);
    }

    function getAmountOut(address tokenIn, uint256 amountIn) public view returns (uint256) {
        if (amountIn == 0) return 0;
        bool isToken0 = tokenIn == token0;
        require(isToken0 || tokenIn == token1, "StableSwap: bad token in");
        uint256 x = isToken0 ? reserve0 : reserve1;
        uint256 y = isToken0 ? reserve1 : reserve0;
        if (x == 0 || y == 0) return 0;
        uint256 d = _getD(x, y, amplification);
        uint256 yNew = _getY(x + amountIn, d, amplification);
        if (yNew >= y) return 0;
        uint256 dy = y - yNew;
        uint256 fee = (dy * feeBps) / FEE_DENOMINATOR;
        return dy - fee;
    }

    function addLiquidity(uint256 amount0, uint256 amount1, uint256 minimumLp, address to)
        external
        nonReentrant
        returns (uint256 liquidity)
    {
        require(amount0 > 0 && amount1 > 0, "StableSwap: zero amount");
        require(to != address(0), "StableSwap: zero recipient");

        IERC20(token0).safeTransferFrom(msg.sender, address(this), amount0);
        IERC20(token1).safeTransferFrom(msg.sender, address(this), amount1);
        uint256 bal0 = IERC20(token0).balanceOf(address(this));
        uint256 bal1 = IERC20(token1).balanceOf(address(this));

        if (totalSupply() == 0) {
            uint256 d = _getD(bal0, bal1, amplification);
            require(d > MINIMUM_LIQUIDITY, "StableSwap: insufficient initial liquidity");
            liquidity = d - MINIMUM_LIQUIDITY;
            _mint(address(this), MINIMUM_LIQUIDITY);
        } else {
            uint256 d0 = _getD(reserve0, reserve1, amplification);
            uint256 d1 = _getD(bal0, bal1, amplification);
            require(d1 > d0 && d0 > 0, "StableSwap: insufficient liquidity minted");
            liquidity = (totalSupply() * (d1 - d0)) / d0;
        }
        require(liquidity > 0 && liquidity >= minimumLp, "StableSwap: insufficient liquidity minted");
        _mint(to, liquidity);
        _update(bal0, bal1);
        emit Mint(msg.sender, amount0, amount1);
    }

    function removeLiquidity(uint256 lpAmount, address to)
        external
        nonReentrant
        returns (uint256 amount0, uint256 amount1)
    {
        require(lpAmount > 0 && to != address(0), "StableSwap: bad remove");
        uint256 supply = totalSupply();
        require(supply > 0 && balanceOf(msg.sender) >= lpAmount, "StableSwap: insufficient LP");

        uint256 bal0 = IERC20(token0).balanceOf(address(this));
        uint256 bal1 = IERC20(token1).balanceOf(address(this));
        amount0 = (bal0 * lpAmount) / supply;
        amount1 = (bal1 * lpAmount) / supply;
        require(amount0 > 0 && amount1 > 0, "StableSwap: insufficient liquidity burned");

        _burn(msg.sender, lpAmount);
        if (amount0 > 0) IERC20(token0).safeTransfer(to, amount0);
        if (amount1 > 0) IERC20(token1).safeTransfer(to, amount1);
        _update(IERC20(token0).balanceOf(address(this)), IERC20(token1).balanceOf(address(this)));
        emit Burn(msg.sender, amount0, amount1, to);
    }

    function swapExactIn(address tokenIn, uint256 amountIn, uint256 minimumOut, address to)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        require(amountIn > 0 && to != address(0), "StableSwap: bad swap");
        bool isToken0 = tokenIn == token0;
        require(isToken0 || tokenIn == token1, "StableSwap: bad token in");
        address tokenOut = isToken0 ? token1 : token0;

        amountOut = getAmountOut(tokenIn, amountIn);
        require(amountOut > 0 && amountOut >= minimumOut, "StableSwap: insufficient output amount");

        uint256 dBefore = _getD(reserve0, reserve1, amplification);
        IERC20(tokenIn).safeTransferFrom(msg.sender, address(this), amountIn);
        IERC20(tokenOut).safeTransfer(to, amountOut);
        uint256 bal0 = IERC20(token0).balanceOf(address(this));
        uint256 bal1 = IERC20(token1).balanceOf(address(this));
        uint256 dAfter = _getD(bal0, bal1, amplification);
        require(dAfter + 2 >= dBefore, "StableSwap: invariant");

        _update(bal0, bal1);
        emit Swap(
            msg.sender,
            isToken0 ? amountIn : 0,
            isToken0 ? 0 : amountIn,
            isToken0 ? 0 : amountOut,
            isToken0 ? amountOut : 0,
            to
        );
    }

    function _update(uint256 bal0, uint256 bal1) internal {
        require(bal0 <= type(uint112).max && bal1 <= type(uint112).max, "StableSwap: overflow");
        reserve0 = bal0;
        reserve1 = bal1;
        emit Sync(uint112(bal0), uint112(bal1));
    }

    function _getD(uint256 x, uint256 y, uint256 amp) internal pure returns (uint256 d) {
        uint256 s = x + y;
        if (s == 0) return 0;
        uint256 ann = amp * 2;
        d = s;
        for (uint256 i = 0; i < 255; i++) {
            uint256 dP = (d * d) / (2 * x);
            dP = (dP * d) / (2 * y);
            uint256 dPrev = d;
            d = (((ann * s) + (dP * 2)) * d) / (((ann - 1) * d) + (3 * dP));
            uint256 diff = d > dPrev ? d - dPrev : dPrev - d;
            if (diff <= 1) break;
        }
    }

    function _getY(uint256 x, uint256 d, uint256 amp) internal pure returns (uint256 y) {
        uint256 ann = amp * 2;
        uint256 c = (d * d) / (2 * x);
        c = (c * d) / (2 * ann);
        uint256 b = x + (d / ann);
        y = d;
        for (uint256 i = 0; i < 255; i++) {
            uint256 yPrev = y;
            y = (y * y + c) / ((2 * y) + b - d);
            uint256 diff = y > yPrev ? y - yPrev : yPrev - y;
            if (diff <= 1) break;
        }
    }
}
