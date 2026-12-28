import fetch from "node-fetch";
import { ethers } from "ethers";

const markets = [
  {
    network: "ethereum", chain: 1,
    asset: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    pool: "0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2",
  },
  {
    network: "base", chain: 8453,
    asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    pool: "0xa238dd80c259a72e81d7e4664a9801593f98d1c5",
  },
];

function isUnits(value) {
  return typeof value === "string" && /^\d{1,78}$/.test(value);
}

async function snapshot({ network, chain, asset, pool }, amount, request) {
  const url = "https://www.bitpont.com/api/v1/read/aave.reserve?network=" + network;
  const unavailable = { network, status: "unavailable" };
  try {
    const response = await request(url, {
      signal: AbortSignal.timeout(8000), redirect: "error", size: 65536,
    });
    if (!response.ok) return unavailable;
    const { resource, state, freshness, data } = await response.json();
    if (
      resource !== "aave.reserve" || state !== "available" || freshness !== "observed" ||
      data.chainId !== chain || data.asset.toLowerCase() !== asset ||
      data.pool.toLowerCase() !== pool || data.decimals !== 6 ||
      !Number.isSafeInteger(data.blockTimestampMs) ||
      !Number.isFinite(data.apy) || data.apy < 0 ||
      !isUnits(data.liquidity) || !isUnits(data.totalSupply) ||
      ![data.active, data.paused, data.frozen].every(flag => typeof flag === "boolean")
    ) return unavailable;
    const age = Date.now() - data.blockTimestampMs;
    if (age < -30000 || age > 300000) return unavailable;

    return {
      network, status: "observed",
      blockTime: new Date(data.blockTimestampMs).toISOString(),
      supplyApyPercent: data.apy,
      availableUsdc: ethers.formatUnits(data.liquidity, 6),
      suppliedUsdc: ethers.formatUnits(data.totalSupply, 6),
      active: data.active, frozen: data.frozen, paused: data.paused,
      ...(amount === undefined ? {} : { exceedsLiquidity: amount > BigInt(data.liquidity) }),
    };
  } catch {
    return unavailable;
  }
}

export async function compareAaveUsdc(args = {}, request = fetch) {
  if (!args || typeof args !== "object" || Array.isArray(args) ||
      Object.keys(args).some(key => key !== "amount")) {
    throw new Error("Expected an object with only the optional amount field");
  }
  let units;
  if (Object.hasOwn(args, "amount")) {
    const { amount } = args;
    if (typeof amount !== "string" || !/^(0|[1-9]\d{0,70})(\.\d{1,6})?$/.test(amount)) {
      throw new Error("Use a decimal USDC string with at most six fractional digits for amount");
    }
    units = ethers.parseUnits(amount, 6);
    if (units === 0n) throw new Error("Amount must be positive");
  }
  return {
    source: "Bitpont / Aave V3",
    note: "Independent market snapshots. Liquidity alone does not establish withdrawal eligibility.",
    reserves: await Promise.all(markets.map(market => snapshot(market, units, request))),
  };
}
