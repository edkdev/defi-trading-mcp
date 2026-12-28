import assert from "node:assert/strict";
import test from "node:test";
import { compareAaveUsdc } from "../src/services/aaveReserve.js";

const read = (fields = {}) => async url => {
  if (url.endsWith("ethereum")) throw new Error("offline");
  return {
    ok: true,
    json: async () => ({
      resource: "aave.reserve", state: "available", freshness: "observed",
      data: {
        chainId: 8453, decimals: 6,
        asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        pool: "0xa238dd80c259a72e81d7e4664a9801593f98d1c5",
        liquidity: "9007199254740992", totalSupply: "9007199254740993",
        apy: 3.2, blockTimestampMs: Date.now(),
        active: true, paused: false, frozen: true, ...fields,
      },
    }),
  };
};

test("one network can fail without hiding the other, amounts stay local and exact", async () => {
  const calls = [];
  const { reserves } = await compareAaveUsdc({ amount: "9007199254.740993" }, url => {
    calls.push(url);
    return read()(url);
  });
  assert.deepEqual(calls, ["ethereum", "base"].map(n =>
    "https://www.bitpont.com/api/v1/read/aave.reserve?network=" + n));
  assert.deepEqual(reserves[0], { network: "ethereum", status: "unavailable" });
  assert.equal(reserves[1].availableUsdc, "9007199254.740992");
  assert.equal(reserves[1].exceedsLiquidity, true);
  assert.equal(reserves[1].frozen, true);
  assert.equal(reserves[1].supplyApyPercent, 3.2);
});

test("rejects malformed or mismatched snapshots", async () => {
  for (const fields of [{ asset: "other" }, { pool: "other" }, { chainId: 1 },
    { decimals: 18 }, { blockTimestampMs: 1 }, { liquidity: "-2" }, { apy: null }]) {
    const { reserves } = await compareAaveUsdc({}, read(fields));
    assert.equal(reserves[1].status, "unavailable");
  }
});

test("invalid inputs do not reach the provider", async () => {
  let calls = 0;
  for (const amount of ["-1", "1.0000001", "0", "1e2", 1]) {
    await assert.rejects(compareAaveUsdc({ amount }, () => calls++));
  }
  assert.equal(calls, 0);
});

test("unknown arguments cannot silently change the requested comparison", async () => {
  let calls = 0;
  for (const args of [{ ammount: "250" }, { amount: "250", network: "polygon" },
    { amount: undefined }, "250", null, []]) {
    await assert.rejects(compareAaveUsdc(args, () => calls++), /amount/i);
  }
  assert.equal(calls, 0);
});

test("only an omitted amount skips the comparison, and exact liquidity is enough", async () => {
  for (const args of [undefined, {}]) {
    const { reserves } = await compareAaveUsdc(args, read());
    assert.equal(reserves[1].status, "observed");
    assert.equal(Object.hasOwn(reserves[1], "exceedsLiquidity"), false);
  }
  const { reserves } = await compareAaveUsdc({ amount: "9007199254.740992" }, read());
  assert.equal(reserves[1].exceedsLiquidity, false);
});
