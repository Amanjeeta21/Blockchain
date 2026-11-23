import { NextResponse } from "next/server";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";

import { TIPJAR_ABI, TIPJAR_ADDRESS } from "@/lib/contracts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export const dynamic = "force-dynamic";

const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(
    process.env.SEPOLIA_RPC_URL || process.env.NEXT_PUBLIC_RPC_URL,
    { timeout: 5_000, retryCount: 0 },
  ),
});

const tipJar = { address: TIPJAR_ADDRESS, abi: TIPJAR_ABI } as const;

export async function GET(request: Request) {
  const searchParams = new URL(request.url).searchParams;
  const limitValue = searchParams.get("limit") ?? String(DEFAULT_LIMIT);
  const before = searchParams.get("before");
  const limit = Number(limitValue);

  if (!/^\d+$/.test(limitValue) || limit < 1 || limit > MAX_LIMIT) {
    return NextResponse.json(
      { error: `Limit must be between 1 and ${MAX_LIMIT}.` },
      { status: 400 },
    );
  }

  if (before !== null && !/^\d+$/.test(before)) {
    return NextResponse.json({ error: "Invalid history cursor." }, { status: 400 });
  }

  try {
    const tipCount = await publicClient.readContract({
      ...tipJar,
      functionName: "getTipCount",
    });

    // The cursor is exclusive so new tips cannot shift the next page.
    const cursor = before === null ? tipCount : BigInt(before);
    const end = cursor < tipCount ? cursor : tipCount;
    const pageSize = end < BigInt(limit) ? Number(end) : limit;
    const tipIndex = (offset: number) => end - BigInt(offset) - 1n;

    const tips =
      pageSize === 0
        ? []
        : await publicClient.multicall({
            allowFailure: false,
            contracts: Array.from({ length: pageSize }, (_, offset) => ({
              ...tipJar,
              functionName: "getTip" as const,
              args: [tipIndex(offset)] as const,
            })),
          });

    const nextIndex = end - BigInt(pageSize);

    return NextResponse.json(
      {
        tips: tips.map((tip, index) => ({
          id: tipIndex(index).toString(),
          sender: tip.from,
          amount: tip.amount.toString(),
          message: tip.message,
          timestamp: tip.timestamp.toString(),
        })),
        nextCursor: nextIndex > 0n ? nextIndex.toString() : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Tip History RPC request failed:", error instanceof Error ? error.name : error);
    return NextResponse.json(
      { error: "Unable to load tip history from Sepolia. Please try again." },
      { status: 502 },
    );
  }
}
