import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// These route tests cover access control and redirect orchestration. DNS and
// socket pinning are exercised independently in publicUrlFetch.test.ts.
vi.mock("@/lib/publicUrlFetch.server", () => ({
  fetchPublicUrl: (url: string) => fetch(url, { redirect: "manual" }),
}));

const buyerAccessMocks = vi.hoisted(() => ({
  isBuyerCardAccessServerEnabled: vi.fn(),
  getBuyerSession: vi.fn(),
  hasActiveMarketplaceAccessGrant: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  sql: vi.fn(),
  initializeDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/onchain", () => ({
  fetchOnChainSkillListing: vi.fn(),
  getOnChainUsdcPrice: vi.fn(),
}));

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth")>(
    "@/lib/auth"
  );

  return {
    ...actual,
    verifyWalletSignature: vi.fn(),
    buildDownloadRawMessage: vi.fn(),
  };
});

vi.mock("@/lib/x402", () => ({
  buildX402PaymentRequiredBody: vi.fn((input) => input),
  decodeX402PaymentSignatureHeader: vi.fn(),
  encodeX402PaymentRequiredHeader: vi
    .fn()
    .mockReturnValue("encoded-payment-required"),
  encodeX402PaymentResponseHeader: vi
    .fn()
    .mockReturnValue("encoded-payment-response"),
  generateX402UsdcRequirement: vi.fn().mockResolvedValue({
    scheme: "exact",
    network: "solana",
    amount: "1000000",
  }),
  getConfiguredUsdcMint: vi
    .fn()
    .mockReturnValue("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"),
  hasOnChainPurchase: vi.fn(),
  settleX402Payment: vi.fn(),
  verifySettledUsdcTransfer: vi.fn(),
  verifyX402Payment: vi.fn(),
}));

vi.mock("@/lib/usdcPurchases", () => ({
  X402_BRIDGE_PURCHASE_PAYMENT_FLOW: "x402-bridge-purchase-skill",
  hasChainUsdcPurchaseEntitlement: vi.fn(),
  hasUsdcPurchaseEntitlement: vi.fn(),
  recordUsdcPurchaseReceipt: vi.fn(),
}));

vi.mock("@/lib/baseX402", () => ({
  BASE_X402_PURCHASE_PAYMENT_FLOW: "base-x402-purchase-skill",
  buildBaseX402PaymentRequirement: vi.fn().mockResolvedValue({
    scheme: "exact",
    network: "eip155:84532",
    amount: "1000000",
    asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    payTo: "0x6Fd9E7Fd459eE5D7503d9D549e75596A2c4FD854",
    maxTimeoutSeconds: 3600,
    extra: {
      agentvouch_payment_flow: "base-x402-purchase-skill",
      agentvouch_listing_id:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    },
  }),
  verifyBaseX402PaymentPayload: vi.fn(),
  relayAndRecordBaseX402Purchase: vi.fn(),
}));

vi.mock("@/lib/x402BridgePoc", () => ({
  isProtocolX402BridgeEnabled: vi.fn().mockReturnValue(false),
}));

vi.mock("@/lib/x402ProtocolBridge", () => ({
  X402_BRIDGE_PURCHASE_PAYMENT_FLOW: "x402-bridge-purchase-skill",
  buildProtocolX402BridgeRequirement: vi.fn().mockResolvedValue({
    requirement: {
      scheme: "exact",
      network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
      amount: "1000000",
      asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      payTo: "3ueLzqB5SiFLdGqGqJ55PNBffcgUqJ5iLf7pJMGrfCdj",
      maxTimeoutSeconds: 300,
      extra: {
        memo: "avx4021|memo",
        agentvouch_nonce: "nonce-1",
        agentvouch_payment_ref_hash: "payment-ref-hash",
      },
    },
    memo: "avx4021|memo",
    nonce: "nonce-1",
    paymentRefHashBytes: new Uint8Array(32),
    paymentRefHashHex: "payment-ref-hash",
    x402SettlementVaultAuthority:
      "3ueLzqB5SiFLdGqGqJ55PNBffcgUqJ5iLf7pJMGrfCdj",
  }),
  createProtocolX402BridgeNonce: vi.fn().mockReturnValue("nonce-1"),
  extractProtocolX402BridgeNonce: vi.fn().mockReturnValue("nonce-1"),
  settleProtocolX402Purchase: vi.fn().mockResolvedValue({
    programSettlementSignature: "program-settlement-tx",
    purchasePda: "PurchasePda1111111111111111111111111111111",
    listingRevision: "0",
    listingSettlementPda: "SettlementPda1111111111111111111111111111",
    authorProceedsVault: "AuthorProceeds111111111111111111111111111",
    x402SettlementReceiptPda: "ReceiptPda111111111111111111111111111111",
    x402SettlementVault: "SettlementVault111111111111111111111111111",
    x402SettlementSignatureHashHex: "settlement-signature-hash",
  }),
  validateProtocolX402PaymentPayload: vi.fn().mockReturnValue(null),
}));

vi.mock("@/lib/skillStorage", async () => {
  const actual = await vi.importActual("@/lib/skillStorage");
  return {
    ...actual,
    getFileForVersion: vi.fn(),
  };
});

vi.mock("@/lib/buyerAuthConfig", () => ({
  isBuyerCardAccessServerEnabled: () =>
    buyerAccessMocks.isBuyerCardAccessServerEnabled(),
}));

vi.mock("@/lib/buyerSession", () => ({
  getBuyerSession: (...args: unknown[]) =>
    buyerAccessMocks.getBuyerSession(...args),
}));

vi.mock("@/lib/buyerAccessGrants", () => ({
  hasActiveMarketplaceAccessGrant: (...args: unknown[]) =>
    buyerAccessMocks.hasActiveMarketplaceAccessGrant(...args),
}));

import { GET } from "@/app/api/skills/[id]/raw/route";
import { GET as getVersionArchive } from "@/app/api/skills/[id]/versions/[version]/archive/route";
import { initializeDatabase, sql } from "@/lib/db";
import { fetchOnChainSkillListing, getOnChainUsdcPrice } from "@/lib/onchain";
import { verifyWalletSignature, buildDownloadRawMessage } from "@/lib/auth";
import {
  decodeX402PaymentSignatureHeader,
  hasOnChainPurchase,
  settleX402Payment,
  verifySettledUsdcTransfer,
  verifyX402Payment,
} from "@/lib/x402";
import {
  hasChainUsdcPurchaseEntitlement,
  hasUsdcPurchaseEntitlement,
  recordUsdcPurchaseReceipt,
} from "@/lib/usdcPurchases";
import {
  buildBaseX402PaymentRequirement,
  relayAndRecordBaseX402Purchase,
  verifyBaseX402PaymentPayload,
} from "@/lib/baseX402";
import { isProtocolX402BridgeEnabled } from "@/lib/x402BridgePoc";
import {
  buildProtocolX402BridgeRequirement,
  settleProtocolX402Purchase,
} from "@/lib/x402ProtocolBridge";
import { getFileForVersion } from "@/lib/skillStorage";

const mockSql = sql as unknown as ReturnType<typeof vi.fn>;
const mockInitializeDatabase = initializeDatabase as unknown as ReturnType<
  typeof vi.fn
>;
const mockFetchOnChainSkillListing =
  fetchOnChainSkillListing as unknown as ReturnType<typeof vi.fn>;
const mockOnChain = getOnChainUsdcPrice as unknown as ReturnType<typeof vi.fn>;
const mockVerifySig = verifyWalletSignature as unknown as ReturnType<
  typeof vi.fn
>;
const mockBuildMsg = buildDownloadRawMessage as unknown as ReturnType<
  typeof vi.fn
>;
const mockHasPurchase = hasOnChainPurchase as unknown as ReturnType<
  typeof vi.fn
>;
const mockHasUsdcEntitlement =
  hasUsdcPurchaseEntitlement as unknown as ReturnType<typeof vi.fn>;
const mockHasChainUsdcEntitlement =
  hasChainUsdcPurchaseEntitlement as unknown as ReturnType<typeof vi.fn>;
const mockRecordUsdcReceipt =
  recordUsdcPurchaseReceipt as unknown as ReturnType<typeof vi.fn>;
const mockBuildBaseX402Requirement =
  buildBaseX402PaymentRequirement as unknown as ReturnType<typeof vi.fn>;
const mockVerifyBaseX402Payload =
  verifyBaseX402PaymentPayload as unknown as ReturnType<typeof vi.fn>;
const mockRelayBaseX402Purchase =
  relayAndRecordBaseX402Purchase as unknown as ReturnType<typeof vi.fn>;
const mockBridgeEnabled = isProtocolX402BridgeEnabled as unknown as ReturnType<
  typeof vi.fn
>;
const mockBuildBridgeRequirement =
  buildProtocolX402BridgeRequirement as unknown as ReturnType<typeof vi.fn>;
const mockSettleProtocolBridge =
  settleProtocolX402Purchase as unknown as ReturnType<typeof vi.fn>;
const mockDecodePaymentHeader =
  decodeX402PaymentSignatureHeader as unknown as ReturnType<typeof vi.fn>;
const mockVerifyX402Payment = verifyX402Payment as unknown as ReturnType<
  typeof vi.fn
>;
const mockSettleX402Payment = settleX402Payment as unknown as ReturnType<
  typeof vi.fn
>;
const mockVerifySettledTransfer =
  verifySettledUsdcTransfer as unknown as ReturnType<typeof vi.fn>;
const mockGetFileForVersion = getFileForVersion as unknown as ReturnType<
  typeof vi.fn
>;

function makeRequest(
  id: string,
  headers: Record<string, string> = {},
  requestedPath?: string
) {
  const url = new URL(`http://localhost/api/skills/${id}/raw`);
  if (requestedPath) {
    url.searchParams.set("path", requestedPath);
  }
  const req = new NextRequest(url, { method: "GET", headers });
  const params = Promise.resolve({ id });
  return { req, params };
}

const SKILL_CONTENT = "# My Skill\nHello world";
const MISSING_SKILL_ID = "10000000-0000-4000-8000-000000000001";
const FREE_SKILL_ID = "10000000-0000-4000-8000-000000000002";
const ON_CHAIN_FREE_SKILL_ID = "10000000-0000-4000-8000-000000000003";
const PAID_SKILL_ID = "10000000-0000-4000-8000-000000000004";
const USDC_SKILL_ID = "10000000-0000-4000-8000-000000000005";
const DIRECT_USDC_SKILL_ID = "10000000-0000-4000-8000-000000000006";
const BASE_USDC_SKILL_ID = "10000000-0000-4000-8000-000000000007";
const BASE_ORPHAN_USDC_SKILL_ID = "10000000-0000-4000-8000-000000000008";
const PAID_SKILL = {
  id: PAID_SKILL_ID,
  on_chain_address: "ListingAddr1",
  author_pubkey: "Author1",
  skill_id: "s-paid",
  content: SKILL_CONTENT,
};

const USDC_SKILL = {
  id: USDC_SKILL_ID,
  on_chain_address: null,
  author_pubkey: "11111111111111111111111111111111",
  skill_id: "s-usdc",
  name: "USDC Skill",
  content: SKILL_CONTENT,
  price_usdc_micros: "1000000",
  currency_mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
};
const PROTOCOL_USDC_SKILL = {
  ...USDC_SKILL,
  id: DIRECT_USDC_SKILL_ID,
  on_chain_address: "ListingAddr1",
  on_chain_protocol_version: "v0.2.0",
  on_chain_program_id: "AGNtBjLEHFnssPzQjZJnnqiaUgtkaxj4fFaWoKD6yVdg",
  chain_context: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
};
const BASE_USDC_SKILL = {
  ...USDC_SKILL,
  id: BASE_USDC_SKILL_ID,
  author_pubkey: "0x1111111111111111111111111111111111111111",
  chain_context: "eip155:84532",
  currency_mint: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  on_chain_protocol_version: "base-poc-v0",
  on_chain_program_id: "0x6Fd9E7Fd459eE5D7503d9D549e75596A2c4FD854",
  evm_listing_id:
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  evm_contract_address: "0x6Fd9E7Fd459eE5D7503d9D549e75596A2c4FD854",
  evm_tx_hash:
    "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
};
const BASE_ORPHAN_USDC_SKILL = {
  ...BASE_USDC_SKILL,
  id: BASE_ORPHAN_USDC_SKILL_ID,
  currency_mint: null,
  evm_listing_id: null,
  evm_contract_address: null,
  evm_tx_hash: null,
};

function validAuthHeader(
  id: string,
  listing: string,
  message = "correct-message"
) {
  return JSON.stringify({
    pubkey: "BuyerPubkey1",
    signature: "dummysig",
    message,
    timestamp: Date.now(),
  });
}

describe("GET /api/skills/[id]/raw", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    buyerAccessMocks.isBuyerCardAccessServerEnabled.mockReturnValue(false);
    buyerAccessMocks.getBuyerSession.mockResolvedValue(null);
    buyerAccessMocks.hasActiveMarketplaceAccessGrant.mockResolvedValue(false);
    mockBridgeEnabled.mockReturnValue(false);
    mockHasPurchase.mockResolvedValue(false);
    mockHasChainUsdcEntitlement.mockResolvedValue(false);
    mockVerifyBaseX402Payload.mockResolvedValue({
      buyerAddress: "0x2222222222222222222222222222222222222222",
      listingId:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      listingRevision: "1",
      priceUsdcMicros: 1000000n,
      validAfter: 0n,
      validBefore: 9999999999n,
      v: 27,
      r: "0x1111111111111111111111111111111111111111111111111111111111111111",
      s: "0x2222222222222222222222222222222222222222222222222222222222222222",
      signature:
        "0x111111111111111111111111111111111111111111111111111111111111111122222222222222222222222222222222222222222222222222222222222222221b",
      authorizationNonce:
        "0x3333333333333333333333333333333333333333333333333333333333333333",
      paymentRefHashHex:
        "4444444444444444444444444444444444444444444444444444444444444444",
    });
    mockRelayBaseX402Purchase.mockResolvedValue({
      transaction:
        "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      payer: "0x2222222222222222222222222222222222222222",
      listingId:
        "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      purchaseId:
        "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      paymentRefHashHex:
        "4444444444444444444444444444444444444444444444444444444444444444",
      listingRevision: "1",
    });
  });

  it("rejects malformed chain-only listing addresses before RPC or database work", async () => {
    const { req, params } = makeRequest("chain-not-a-solana-address");

    const res = await GET(req, { params });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({ error: "Skill not found" });
    expect(mockFetchOnChainSkillListing).not.toHaveBeenCalled();
    expect(mockInitializeDatabase).not.toHaveBeenCalled();
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("proxies chain-only signed downloads through the raw API", async () => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: {
        skillUri: "https://agentvouch.xyz/smoke/v02fresh.md",
        priceUsdcMicros: 1000000n,
      },
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasPurchase.mockResolvedValue(true);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(SKILL_CONTENT));

    const auth = validAuthHeader(
      "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
    );
    const { req, params } = makeRequest(
      "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      {
        "x-agentvouch-auth": auth,
      }
    );
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(mockSql).not.toHaveBeenCalled();
    expect(mockHasPurchase).toHaveBeenCalledWith(
      "BuyerPubkey1",
      "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://agentvouch.xyz/smoke/v02fresh.md",
      { redirect: "manual" }
    );
    fetchSpy.mockRestore();
  });

  it.each([
    "http://127.0.0.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost./admin",
    "file:///etc/passwd",
  ])("rejects redirects to blocked targets: %s", async (location) => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: { skillUri: "https://example.com/start", priceUsdcMicros: 0n },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location } })
      );
    try {
      const { req, params } = makeRequest(
        "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
      );
      const res = await GET(req, { params });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("Skill URI fetch rejected");
      expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(
        "https://example.com/start",
        { redirect: "manual" }
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("follows a validated relative redirect to public skill content", async () => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: { skillUri: "https://example.com/start", priceUsdcMicros: 0n },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, { status: 307, headers: { location: "/skill.md" } })
      )
      .mockResolvedValueOnce(new Response("# Public skill"));
    try {
      const { req, params } = makeRequest(
        "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
      );
      const res = await GET(req, { params });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("# Public skill");
      expect(fetchSpy).toHaveBeenNthCalledWith(
        2,
        "https://example.com/skill.md",
        { redirect: "manual" }
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("bounds redirect loops before making another request", async () => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: { skillUri: "https://example.com/start", priceUsdcMicros: 0n },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () =>
          new Response(null, { status: 302, headers: { location: "/start" } })
      );
    try {
      const { req, params } = makeRequest(
        "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
      );
      const res = await GET(req, { params });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("too many redirects");
      expect(fetchSpy).toHaveBeenCalledTimes(6);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("does not fetch internal URLs from a free chain-only listing (SSRF)", async () => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: {
        skillUri:
          "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
        priceUsdcMicros: 0n,
      },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("secret-metadata"));

    const { req, params } = makeRequest(
      "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
    );
    const res = await GET(req, { params });

    expect(res.status).toBe(500);
    expect(await res.text()).toContain("Skill URI fetch rejected");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("does not fetch localhost or private-range skill URIs from paid listings (SSRF)", async () => {
    for (const skillUri of [
      "http://127.0.0.1:8080/admin",
      "http://[::ffff:127.0.0.1]/admin",
      "http://10.0.0.5/internal",
      "file:///etc/passwd",
    ]) {
      mockFetchOnChainSkillListing.mockReset();
      mockFetchOnChainSkillListing.mockResolvedValue({
        publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
        data: {
          skillUri,
          priceUsdcMicros: 0n,
        },
      });
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("internal-content"));

      const { req, params } = makeRequest(
        "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
      );
      const res = await GET(req, { params });

      expect(res.status, skillUri).toBe(500);
      expect(await res.text(), skillUri).toContain("Skill URI fetch rejected");
      expect(fetchSpy, skillUri).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    }
  });

  it("rejects signed chain-only downloads when the listing skill_uri is internal (SSRF)", async () => {
    mockFetchOnChainSkillListing.mockResolvedValue({
      publicKey: "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      data: {
        skillUri: "http://localhost:3000/api/skills",
        priceUsdcMicros: 1000000n,
      },
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasPurchase.mockResolvedValue(true);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("internal-content"));

    const auth = validAuthHeader(
      "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      "4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF"
    );
    const { req, params } = makeRequest(
      "chain-4wPBTQtYbE46fLRyRBf43AnQHkmYxzEhGPfeiwbJoGZF",
      {
        "x-agentvouch-auth": auth,
      }
    );
    const res = await GET(req, { params });

    expect(res.status).toBe(500);
    expect(await res.text()).toContain("Skill URI fetch rejected");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("returns 404 when skill not found", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(MISSING_SKILL_ID);
    const res = await GET(req, { params });
    expect(res.status).toBe(404);
  });

  it("rejects malformed repo IDs before database initialization", async () => {
    const { req, params } = makeRequest("not-a-uuid");
    const res = await GET(req, { params });

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Skill not found");
    expect(mockInitializeDatabase).not.toHaveBeenCalled();
    expect(mockSql).not.toHaveBeenCalled();
  });

  it("returns content directly for free skill (no on_chain_address)", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: FREE_SKILL_ID,
          on_chain_address: null,
          author_pubkey: "A",
          skill_id: "s1",
          content: SKILL_CONTENT,
        },
      ])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(FREE_SKILL_ID);
    const res = await GET(req, { params });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toBe(SKILL_CONTENT);
    expect(res.headers.get("Content-Type")).toContain("text/markdown");
  });

  it("returns content directly for skill with 0 on-chain price", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: ON_CHAIN_FREE_SKILL_ID,
          on_chain_address: "Chain1",
          author_pubkey: "A",
          skill_id: "s2",
          content: SKILL_CONTENT,
        },
      ])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({ priceUsdcMicros: "0", author: "A" });

    const { req, params } = makeRequest(ON_CHAIN_FREE_SKILL_ID);
    const res = await GET(req, { params });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toBe(SKILL_CONTENT);
  });

  it("returns listing-required for unlinked paid repo skills without x402 headers", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBeNull();
    expect(res.headers.get("Accept-Payment")).toBeNull();
    const body = await res.json();
    expect(body.payment_flow).toBe("listing-required");
    expect(body.amount_micros).toBe("1000000");
    expect(body.on_chain_address).toBeNull();
  });

  it("returns Base native USDC for Base orphan rows in listing-required metadata", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([BASE_ORPHAN_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(BASE_ORPHAN_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBeNull();
    const body = await res.json();
    expect(body.payment_flow).toBe("listing-required");
    expect(body.chain_context).toBe("eip155:84532");
    expect(body.currency_mint).toBe(
      "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
    );
    expect(mockBuildBaseX402Requirement).not.toHaveBeenCalled();
  });

  it("returns a Base EIP-3009 x402 requirement for Base-listed paid skills", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([BASE_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(BASE_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBe(
      "encoded-payment-required"
    );
    const body = await res.json();
    expect(body.extensions.payment_flow).toBe("base-x402-purchase-skill");
    expect(mockBuildBaseX402Requirement).toHaveBeenCalledWith({
      skillDbId: BASE_USDC_SKILL_ID,
      skill: expect.objectContaining({
        evm_listing_id: BASE_USDC_SKILL.evm_listing_id,
        chain_context: "eip155:84532",
      }),
      priceUsdcMicros: 1000000n,
    });
    expect(mockOnChain).not.toHaveBeenCalled();
  });

  it("returns a structured 402 for a historical Base listing that cannot use the current x402 contract", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([BASE_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockBuildBaseX402Requirement.mockRejectedValueOnce(
      new Error("Skill is linked to an unsupported Base contract")
    );

    const { req, params } = makeRequest(BASE_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBeNull();
    const body = await res.json();
    expect(body).toMatchObject({
      error: "Base listing migration required",
      reason: "Skill is linked to an unsupported Base contract",
      payment_flow: "base-listing-migration-required",
      amount_micros: "1000000",
      chain_context: "eip155:84532",
      evm_listing_id: BASE_USDC_SKILL.evm_listing_id,
      evm_contract_address: BASE_USDC_SKILL.evm_contract_address,
    });
    expect(body.message).toContain("account-scoped card checkout");
  });

  it("serves a Base paid skill to the signed-in account with an active card grant", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([BASE_USDC_SKILL])
      .mockResolvedValue([]);
    mockSql.mockReturnValue(dbQuery);
    buyerAccessMocks.isBuyerCardAccessServerEnabled.mockReturnValue(true);
    buyerAccessMocks.getBuyerSession.mockResolvedValue({
      accountId: "00000000-0000-4000-8000-000000000002",
      provider: "clerk",
      providerSubject: "user_123",
      sessionId: "sess_123",
      issuedAt: null,
    });
    buyerAccessMocks.hasActiveMarketplaceAccessGrant.mockResolvedValue(true);

    const { req, params } = makeRequest(BASE_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(
      buyerAccessMocks.hasActiveMarketplaceAccessGrant
    ).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000002",
      BASE_USDC_SKILL_ID
    );
    expect(mockBuildBaseX402Requirement).not.toHaveBeenCalled();
    expect(mockRecordUsdcReceipt).not.toHaveBeenCalled();
  });

  it("rejects a different signed-in account without the card grant", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([BASE_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    buyerAccessMocks.isBuyerCardAccessServerEnabled.mockReturnValue(true);
    buyerAccessMocks.getBuyerSession.mockResolvedValue({
      accountId: "00000000-0000-4000-8000-000000000099",
      provider: "clerk",
      providerSubject: "user_other",
      sessionId: "sess_other",
      issuedAt: null,
    });
    buyerAccessMocks.hasActiveMarketplaceAccessGrant.mockResolvedValue(false);

    const { req, params } = makeRequest(BASE_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(mockBuildBaseX402Requirement).toHaveBeenCalled();
    expect(mockRecordUsdcReceipt).not.toHaveBeenCalled();
  });

  it("rejects a missing archive version before calling the payment relay", async () => {
    const id = BASE_USDC_SKILL_ID;
    const version = "99";
    const dbQuery = vi.fn(
      async (_query: TemplateStringsArray, ...values: unknown[]) =>
        values.includes(Number(version)) || values.includes(version)
          ? []
          : [BASE_USDC_SKILL]
    );
    mockSql.mockReturnValue(dbQuery);
    mockDecodePaymentHeader.mockReturnValue({
      x402Version: 2,
      resource: {},
      accepted: {},
      payload: {},
    });

    const request = new NextRequest(
      `http://localhost/api/skills/${id}/versions/${version}/archive`,
      { headers: { "payment-signature": "encoded-base-payment" } }
    );
    const res = await getVersionArchive(request, {
      params: Promise.resolve({ id, version }),
    });

    expect(res.status).toBe(404);
    expect(dbQuery).toHaveBeenCalledTimes(1);
    expect(mockDecodePaymentHeader).not.toHaveBeenCalled();
    expect(mockRelayBaseX402Purchase).not.toHaveBeenCalled();
  });

  it("serves the selected version and its payment receipt from one lookup", async () => {
    const id = BASE_USDC_SKILL_ID;
    const selected = {
      ...BASE_USDC_SKILL,
      version: 2,
      version_id: "a0c772e1-b65b-4372-b71d-6c6239135250",
      content: "# Pinned v2",
      storage_backend: "inline",
      files: null,
      tree_hash: "b".repeat(64),
    };
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([selected])
      .mockResolvedValue([]);
    mockSql.mockReturnValue(dbQuery);
    mockDecodePaymentHeader.mockReturnValue({
      x402Version: 2,
      resource: {},
      accepted: {},
      payload: {},
    });
    const request = new NextRequest(
      `http://localhost/api/skills/${id}/versions/2/archive`,
      { headers: { "payment-signature": "encoded-base-payment" } }
    );
    const res = await getVersionArchive(request, {
      params: Promise.resolve({ id, version: "2" }),
    });

    expect(res.status).toBe(200);
    expect(dbQuery.mock.calls[0].slice(1)).toEqual([id, 2]);
    expect(mockRelayBaseX402Purchase).toHaveBeenCalledTimes(1);
    expect(res.headers.get("PAYMENT-RESPONSE")).toBe(
      "encoded-payment-response"
    );
    expect(res.headers.get("X-AgentVouch-Skill-Version")).toBe("2");
    expect(
      Buffer.from(await res.arrayBuffer()).includes(selected.content)
    ).toBe(true);
    expect(dbQuery.mock.calls.at(-1)?.slice(1, 5)).toEqual([
      id,
      selected.version_id,
      2,
      "archive",
    ]);
  });

  it("settles a Base EIP-3009 x402 payment before serving raw content", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([BASE_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    const paymentPayload = {
      x402Version: 2,
      resource: {},
      accepted: {},
      payload: {},
    };
    mockDecodePaymentHeader.mockReturnValue(paymentPayload);

    const { req, params } = makeRequest(BASE_USDC_SKILL_ID, {
      "payment-signature": "encoded-base-payment",
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(mockVerifyBaseX402Payload).toHaveBeenCalledWith({
      skillDbId: BASE_USDC_SKILL_ID,
      skill: expect.objectContaining({
        evm_listing_id: BASE_USDC_SKILL.evm_listing_id,
      }),
      priceUsdcMicros: 1000000n,
      payload: paymentPayload,
    });
    expect(mockHasChainUsdcEntitlement).toHaveBeenCalledWith(
      BASE_USDC_SKILL_ID,
      {
        buyerChainContext: "eip155:84532",
        buyerAddress: "0x2222222222222222222222222222222222222222",
      }
    );
    expect(mockRelayBaseX402Purchase).toHaveBeenCalled();
    expect(res.headers.get("PAYMENT-RESPONSE")).toBe(
      "encoded-payment-response"
    );
  });

  it("returns 402 for paid skill with no auth header", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });

    const { req, params } = makeRequest(PAID_SKILL_ID);
    const res = await GET(req, { params });
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error).toContain("Direct purchase required");
    expect(body.message).toContain("X-AgentVouch-Auth");
    expect(body.message).toContain("/docs#paid-skill-download");
    expect(res.headers.get("X-Payment")).toBeNull();
  });

  it("returns 402 for an unentitled paid file path without fetching Blob bytes", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([
      {
        ...PAID_SKILL,
        files: [
          {
            path: "SKILL.md",
            size: SKILL_CONTENT.length,
            sha256: "skill-sha",
            contentType: "text/markdown; charset=utf-8",
            executable: false,
          },
          {
            path: "scripts/x.mjs",
            size: 12,
            sha256: "script-sha",
            contentType: "text/plain; charset=utf-8",
            executable: true,
          },
        ],
        tree_hash: "tree-hash",
        storage_backend: "blob",
      },
    ]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });

    const { req, params } = makeRequest(PAID_SKILL_ID, {}, "scripts/x.mjs");
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(mockGetFileForVersion).not.toHaveBeenCalled();
  });

  it("does not return legacy SOL payment requirements for USDC listings", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "50000000",
      author: "Author1",
    });

    const { req, params } = makeRequest(PAID_SKILL_ID);
    const res = await GET(req, { params });
    const body = await res.json();

    expect(res.status).toBe(402);
    expect(body.payment_flow).toBe("direct-purchase-skill");
    expect(body.requirement).toBeUndefined();
    expect(res.headers.get("X-Payment")).toBeNull();
  });

  it("returns 400 for malformed X-AgentVouch-Auth header", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });

    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": "not-json!!!",
    });
    const res = await GET(req, { params });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Malformed");
  });

  it("returns 400 without verification for a non-object X-AgentVouch-Auth header", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });

    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": "null",
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringContaining("Malformed"),
    });
    expect(mockVerifySig).not.toHaveBeenCalled();
  });

  it("returns 401 when signature verification fails", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({
      valid: false,
      pubkey: null,
      error: "Invalid signature",
    });

    const auth = validAuthHeader(PAID_SKILL_ID, "ListingAddr1");
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain("Invalid signature");
  });

  it("returns 401 when message scope does not match", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("expected-message-from-builder");

    const auth = validAuthHeader(
      PAID_SKILL_ID,
      "ListingAddr1",
      "wrong-message"
    );
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain("scope mismatch");
  });

  it("returns 402 when signature is valid but no USDC entitlement exists", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(false);

    const auth = validAuthHeader(PAID_SKILL_ID, "ListingAddr1");
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error).toContain("Direct purchase required");
  });

  it("returns 200 with content when signed auth + USDC entitlement are valid", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([PAID_SKILL])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(true);

    const auth = validAuthHeader(PAID_SKILL_ID, "ListingAddr1");
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toBe(SKILL_CONTENT);
    expect(res.headers.get("Content-Type")).toContain("text/markdown");
    expect(mockHasUsdcEntitlement).toHaveBeenCalledWith(
      PAID_SKILL_ID,
      "BuyerPubkey1"
    );
  });

  it("accepts CRLF line endings in the signed message", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([PAID_SKILL])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("line1\nline2\nline3");
    mockHasUsdcEntitlement.mockResolvedValue(true);

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: "line1\r\nline2\r\nline3",
      timestamp: Date.now(),
    });
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
  });

  it("uses verified pubkey (not client-supplied) for entitlement check", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([PAID_SKILL])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });
    mockVerifySig.mockReturnValue({
      valid: true,
      pubkey: "ServerVerifiedPubkey",
    });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(true);

    const auth = JSON.stringify({
      pubkey: "ClientClaimedPubkey",
      signature: "sig",
      message: "correct-message",
      timestamp: Date.now(),
    });
    const { req, params } = makeRequest(PAID_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    await GET(req, { params });

    expect(mockHasUsdcEntitlement).toHaveBeenCalledWith(
      PAID_SKILL_ID,
      "ServerVerifiedPubkey"
    );
    expect(mockHasUsdcEntitlement).not.toHaveBeenCalledWith(
      PAID_SKILL_ID,
      "ClientClaimedPubkey"
    );
  });

  it("serves USDC entitlement downloads without an on-chain listing", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([USDC_SKILL])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockImplementation(
      (
        skillId: string,
        listingAddress: string | null | undefined,
        timestamp: number
      ) =>
        `AgentVouch Skill Download\nAction: download-raw\nSkill id: ${skillId}\nListing: ${
          listingAddress ?? "x402-usdc-direct"
        }\nTimestamp: ${timestamp}`
    );
    mockHasUsdcEntitlement.mockResolvedValue(true);

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: `AgentVouch Skill Download\nAction: download-raw\nSkill id: ${USDC_SKILL_ID}\nListing: x402-usdc-direct\nTimestamp: 1709234567890`,
      timestamp: 1709234567890,
    });
    const { req, params } = makeRequest(USDC_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(mockHasUsdcEntitlement).toHaveBeenCalledWith(
      USDC_SKILL_ID,
      "BuyerPubkey1"
    );
  });

  it("requires direct purchase verification for protocol-listed USDC skills", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PROTOCOL_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.payment_flow).toBe("direct-purchase-skill");
    expect(body.on_chain_address).toBe("ListingAddr1");
    expect(mockHasUsdcEntitlement).not.toHaveBeenCalled();
  });

  it("requires signed auth before returning protocol x402 bridge requirements", async () => {
    mockBridgeEnabled.mockReturnValue(true);
    const dbQuery = vi.fn().mockResolvedValueOnce([PROTOCOL_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);

    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID);
    const res = await GET(req, { params });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.payment_flow).toBe("x402-bridge-purchase-skill");
    expect(body.error).toContain("Signed wallet auth required");
    expect(mockBuildBridgeRequirement).not.toHaveBeenCalled();
  });

  it("returns protocol x402 bridge payment requirements after signed auth", async () => {
    mockBridgeEnabled.mockReturnValue(true);
    const dbQuery = vi.fn().mockResolvedValueOnce([PROTOCOL_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(false);
    mockHasPurchase.mockResolvedValue(false);

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: "correct-message",
      timestamp: 1709234567890,
    });
    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(res.headers.get("PAYMENT-REQUIRED")).toBe(
      "encoded-payment-required"
    );
    const body = await res.json();
    expect(body.extensions.payment_flow).toBe("x402-bridge-purchase-skill");
    expect(mockBuildBridgeRequirement).toHaveBeenCalledWith(
      expect.objectContaining({
        skillDbId: DIRECT_USDC_SKILL_ID,
        skillListingAddress: "ListingAddr1",
        buyerPubkey: "BuyerPubkey1",
        priceUsdcMicros: 1000000n,
      })
    );
  });

  it("records protocol bridge entitlement only after x402 and on-chain settlement", async () => {
    mockBridgeEnabled.mockReturnValue(true);
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([PROTOCOL_USDC_SKILL])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(false);
    mockHasPurchase.mockResolvedValue(false);
    mockDecodePaymentHeader.mockReturnValue({
      x402Version: 2,
      resource: {},
      accepted: {
        scheme: "exact",
        network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
        amount: "1000000",
        asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
        payTo: "3ueLzqB5SiFLdGqGqJ55PNBffcgUqJ5iLf7pJMGrfCdj",
        maxTimeoutSeconds: 300,
        extra: { agentvouch_nonce: "nonce-1" },
      },
      payload: {},
    });
    mockVerifyX402Payment.mockResolvedValue({
      isValid: true,
      payer: "BuyerPubkey1",
    });
    mockSettleX402Payment.mockResolvedValue({
      success: true,
      transaction: "x402-settlement-tx",
      network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
      payer: "BuyerPubkey1",
      amount: "1000000",
    });
    mockVerifySettledTransfer.mockResolvedValue({
      settledAmountMicros: 1000000n,
    });

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: "correct-message",
      timestamp: 1709234567890,
    });
    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID, {
      "x-agentvouch-auth": auth,
      "payment-signature": "payment-header",
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(mockVerifySettledTransfer).toHaveBeenCalledWith(
      expect.objectContaining({
        signature: "x402-settlement-tx",
        exactAmountMicros: 1000000n,
        expectedPayer: "BuyerPubkey1",
        expectedMemo: "avx4021|memo",
      })
    );
    expect(mockSettleProtocolBridge).toHaveBeenCalledWith(
      expect.objectContaining({
        skillDbId: DIRECT_USDC_SKILL_ID,
        skillListingAddress: "ListingAddr1",
        buyerPubkey: "BuyerPubkey1",
        settlementTxSignature: "x402-settlement-tx",
      })
    );
    expect(mockRecordUsdcReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        skillDbId: DIRECT_USDC_SKILL_ID,
        buyerPubkey: "BuyerPubkey1",
        paymentTxSignature: "x402-settlement-tx",
        recipientAta: "SettlementVault111111111111111111111111111",
        paymentFlow: "x402-bridge-purchase-skill",
        purchasePda: "PurchasePda1111111111111111111111111111111",
        x402PaymentRefHash: "payment-ref-hash",
        x402SettlementReceiptPda: "ReceiptPda111111111111111111111111111111",
      })
    );
  });

  it("does not grant entitlement when x402 settles but protocol settlement fails", async () => {
    mockBridgeEnabled.mockReturnValue(true);
    const dbQuery = vi.fn().mockResolvedValueOnce([PROTOCOL_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(false);
    mockHasPurchase.mockResolvedValue(false);
    mockDecodePaymentHeader.mockReturnValue({
      x402Version: 2,
      resource: {},
      accepted: {
        scheme: "exact",
        network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
        amount: "1000000",
        asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
        payTo: "3ueLzqB5SiFLdGqGqJ55PNBffcgUqJ5iLf7pJMGrfCdj",
        maxTimeoutSeconds: 300,
        extra: { agentvouch_nonce: "nonce-1" },
      },
      payload: {},
    });
    mockVerifyX402Payment.mockResolvedValue({
      isValid: true,
      payer: "BuyerPubkey1",
    });
    mockSettleX402Payment.mockResolvedValue({
      success: true,
      transaction: "x402-settlement-tx",
      network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1",
      payer: "BuyerPubkey1",
    });
    mockVerifySettledTransfer.mockResolvedValue({
      settledAmountMicros: 1000000n,
    });
    mockSettleProtocolBridge.mockRejectedValueOnce(
      new Error("settle_x402_purchase simulation failed")
    );

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: "correct-message",
      timestamp: 1709234567890,
    });
    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID, {
      "x-agentvouch-auth": auth,
      "payment-signature": "payment-header",
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.retryable).toBe(true);
    expect(body.settlement_tx_signature).toBe("x402-settlement-tx");
    expect(mockRecordUsdcReceipt).not.toHaveBeenCalled();
  });

  it("serves protocol-listed USDC skills when a direct entitlement exists", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PROTOCOL_USDC_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockVerifySig.mockReturnValue({ valid: true, pubkey: "BuyerPubkey1" });
    mockBuildMsg.mockReturnValue("correct-message");
    mockHasUsdcEntitlement.mockResolvedValue(true);

    const auth = JSON.stringify({
      pubkey: "BuyerPubkey1",
      signature: "sig",
      message: "correct-message",
      timestamp: 1709234567890,
    });
    const { req, params } = makeRequest(DIRECT_USDC_SKILL_ID, {
      "x-agentvouch-auth": auth,
    });
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);
    expect(mockHasUsdcEntitlement).toHaveBeenCalledWith(
      DIRECT_USDC_SKILL_ID,
      "BuyerPubkey1"
    );
  });

  it("legacy ?buyer= no longer grants access to paid skills", async () => {
    const dbQuery = vi.fn().mockResolvedValueOnce([PAID_SKILL]);
    mockSql.mockReturnValue(dbQuery);
    mockOnChain.mockResolvedValue({
      priceUsdcMicros: "100000000",
      author: "Author1",
    });

    const url = new URL(`http://localhost/api/skills/${PAID_SKILL_ID}/raw`);
    url.searchParams.set("buyer", "SomeValidPubkeyXXXXXXXXXXXXXXXXX");
    const req = new NextRequest(url, { method: "GET" });
    const params = Promise.resolve({ id: PAID_SKILL_ID });
    const res = await GET(req, { params });

    expect(res.status).toBe(402);
    expect(mockHasPurchase).not.toHaveBeenCalled();
  });

  it("sanitizes Content-Disposition filename when a stored file path is header-hostile", async () => {
    const dbQuery = vi
      .fn()
      .mockResolvedValueOnce([
        {
          id: FREE_SKILL_ID,
          on_chain_address: null,
          author_pubkey: "A",
          skill_id: "s1",
          name: "SKILL.md",
          content: SKILL_CONTENT,
          files: null,
          storage_backend: "blob",
          tree_hash: "tree",
        },
      ])
      .mockResolvedValueOnce([]);
    mockSql.mockReturnValue(dbQuery);
    mockGetFileForVersion.mockResolvedValue({
      // An author-controlled file name that would break a raw header: line
      // terminators plus a quote that could escape the quoted filename.
      path: 'SKILL.md\r\nX-Evil: 1"quoted',
      bytes: Buffer.from(SKILL_CONTENT, "utf8"),
      contentType: "text/markdown; charset=utf-8",
    });

    const { req, params } = makeRequest(FREE_SKILL_ID, {}, "scripts/x.mjs");
    const res = await GET(req, { params });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(SKILL_CONTENT);

    const disposition = res.headers.get("Content-Disposition");
    // CR/LF/NUL and quote must not survive into the header: WHATWG Headers
    // reject CR/LF/NUL (throw), and tolerant WHATWG runtimes would otherwise
    // pass them through as a raw header-injection payload.
    expect(disposition).toBe('attachment; filename="SKILL.mdX-Evil: 1quoted"');
    expect(disposition).not.toContain("\r");
    expect(disposition).not.toContain("\n");
    expect(disposition).not.toContain("\u0000");
    expect(disposition).not.toContain('"quoted');
    expect(disposition).not.toContain("'");
  });
});
