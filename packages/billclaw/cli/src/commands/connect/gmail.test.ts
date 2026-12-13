/**
 * Tests for Gmail connect CLI command
 *
 * Verifies relay.apiKey validation, Authorization header on POST /api/connect/session,
 * spinner error cleanup, and end-to-end completion against a stub relay requiring the key.
 */

import http from "node:http"
import type { AddressInfo } from "node:net"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { BillclawConfig } from "@firela/billclaw-core"
import { createMockCliContext, mockConsole } from "../../__tests__/test-utils.js"

const { mockOpen, mockSpinner } = vi.hoisted(() => ({
  mockOpen: vi.fn().mockResolvedValue(undefined),
  mockSpinner: {
    start: vi.fn().mockReturnThis(),
    succeed: vi.fn().mockReturnThis(),
    fail: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    stop: vi.fn().mockReturnThis(),
  },
}))

vi.mock("open", () => ({
  default: mockOpen,
}))

vi.mock("../../utils/progress.js", () => ({
  Spinner: vi.fn(() => mockSpinner),
}))

import { runGmailConnect } from "./gmail.js"

interface StubRelayHandle {
  baseUrl: string
  sessionAuthHeaders: Array<string | undefined>
  sessionBodies: Array<Record<string, unknown>>
  credentialRequests: Array<{ sessionId: string; codeVerifier: string | null; auth: string | undefined }>
  close: () => Promise<void>
}

async function startStubRelay(expectedApiKey: string): Promise<StubRelayHandle> {
  const sessionAuthHeaders: Array<string | undefined> = []
  const sessionBodies: Array<Record<string, unknown>> = []
  const credentialRequests: Array<{
    sessionId: string
    codeVerifier: string | null
    auth: string | undefined
  }> = []

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1")

    if (req.method === "POST" && reqUrl.pathname === "/api/connect/session") {
      const auth = req.headers.authorization
      sessionAuthHeaders.push(auth)

      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf-8")
        try {
          sessionBodies.push(JSON.parse(raw) as Record<string, unknown>)
        } catch {
          sessionBodies.push({})
        }

        if (auth !== `Bearer ${expectedApiKey}`) {
          res.writeHead(401, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: { code: "unauthorized", message: "invalid api key" } }))
          return
        }

        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            success: true,
            data: {
              session_id: "stub-session-001",
              provider: "gmail",
              expires_at: Math.floor(Date.now() / 1000) + 600,
            },
          }),
        )
      })
      return
    }

    if (req.method === "GET" && reqUrl.pathname.startsWith("/api/connect/credentials/")) {
      const sessionId = reqUrl.pathname.slice("/api/connect/credentials/".length)
      credentialRequests.push({
        sessionId,
        codeVerifier: reqUrl.searchParams.get("code_verifier"),
        auth: req.headers.authorization,
      })

      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(
        JSON.stringify({
          success: true,
          data: {
            session_id: sessionId,
            provider: "gmail",
            public_token: JSON.stringify({
              access_token: "ya29.stub-gmail-access-token",
              expires_in: 3600,
            }),
            metadata: "alice@example.com",
          },
        }),
      )
      return
    }

    res.writeHead(404, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ error: "not_found" }))
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    sessionAuthHeaders,
    sessionBodies,
    credentialRequests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}

function createGmailCliContext(relayOverrides?: Partial<NonNullable<BillclawConfig["relay"]>>) {
  const context = createMockCliContext({
    relay: relayOverrides
      ? {
          timeout: 30000,
          maxRetries: 3,
          ...relayOverrides,
        }
      : undefined,
  })
  const saveConfig = vi.fn().mockResolvedValue(undefined)
  ;(context.runtime.config as unknown as { saveConfig: typeof saveConfig }).saveConfig = saveConfig
  return { context, saveConfig }
}

describe("billclaw connect gmail", () => {
  const originalOpenBrowser = process.env.BILLCLAW_OPEN_BROWSER
  let consoleCapture: ReturnType<typeof mockConsole>
  let exitSpy: ReturnType<typeof vi.spyOn>
  let stub: StubRelayHandle | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    mockSpinner.start.mockReturnThis()
    mockSpinner.succeed.mockReturnThis()
    mockSpinner.fail.mockReturnThis()
    delete process.env.BILLCLAW_OPEN_BROWSER
    consoleCapture = mockConsole()
    exitSpy = vi.spyOn(process, "exit").mockImplementation((() => {
      throw new Error("process.exit")
    }) as never)
  })

  afterEach(async () => {
    consoleCapture.restore()
    exitSpy.mockRestore()
    if (originalOpenBrowser === undefined) {
      delete process.env.BILLCLAW_OPEN_BROWSER
    } else {
      process.env.BILLCLAW_OPEN_BROWSER = originalOpenBrowser
    }
    if (stub) {
      await stub.close()
      stub = null
    }
  })

  it("stops before opening browser with a relay.apiKey message when relay.apiKey is unset", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const { context } = createGmailCliContext({ url: "https://relay.firela.io" })

    await expect(runGmailConnect(context, {})).rejects.toThrow("process.exit")

    expect(exitSpy).toHaveBeenCalledWith(1)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(mockOpen).not.toHaveBeenCalled()

    const combined = consoleCapture.output.join("\n")
    expect(combined).toContain("Error: relay.apiKey not configured")
    expect(combined).toContain("relay:")
    expect(combined).toContain("apiKey:")

    fetchSpy.mockRestore()
  })

  it("marks sessionSpinner failed and does not open browser when relay rejects session creation", async () => {
    stub = await startStubRelay("rk_expected_key")
    const { context } = createGmailCliContext({
      url: stub.baseUrl,
      apiKey: "rk_invalid_key",
    })

    await expect(runGmailConnect(context, { timeout: 0.05 })).rejects.toThrow(
      "Failed to create gmail connect session: 401",
    )

    expect(mockSpinner.fail).toHaveBeenCalledWith("Failed to create connect session")
    expect(mockOpen).not.toHaveBeenCalled()
    expect(stub.sessionAuthHeaders).toEqual(["Bearer rk_invalid_key"])
  })

  it("completes against a stub relay that rejects missing key with 401 and accepts relay.apiKey", async () => {
    const expectedKey = "rk_live_stub_key_123"
    stub = await startStubRelay(expectedKey)

    // Verify the stub relay actually enforces authentication when no key is sent
    const unauthRes = await fetch(`${stub.baseUrl}/api/connect/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "gmail",
        code_challenge: "dummy-challenge",
        code_challenge_method: "S256",
      }),
    })
    expect(unauthRes.status).toBe(401)

    const { context, saveConfig } = createGmailCliContext({
      url: stub.baseUrl,
      apiKey: expectedKey,
    })

    await runGmailConnect(context, { timeout: 0.05 })

    // Second session call came from runGmailConnect with Authorization: Bearer <relay.apiKey>
    expect(stub.sessionAuthHeaders).toEqual([undefined, `Bearer ${expectedKey}`])
    expect(stub.sessionBodies[1]).toMatchObject({
      provider: "gmail",
      code_challenge_method: "S256",
    })
    expect(typeof stub.sessionBodies[1]?.code_challenge).toBe("string")

    expect(mockOpen).toHaveBeenCalledWith(
      `${stub.baseUrl}/connect/gmail?session=stub-session-001`,
    )

    expect(stub.credentialRequests).toHaveLength(1)
    expect(stub.credentialRequests[0]?.sessionId).toBe("stub-session-001")
    expect(stub.credentialRequests[0]?.codeVerifier).toBeTruthy()
    expect(stub.credentialRequests[0]?.auth).toBeUndefined()

    expect(saveConfig).toHaveBeenCalledTimes(1)
    const savedConfig = saveConfig.mock.calls[0]?.[0] as BillclawConfig
    expect(savedConfig.accounts).toHaveLength(1)
    expect(savedConfig.accounts[0]).toMatchObject({
      type: "gmail",
      gmailEmailAddress: "alice@example.com",
      gmailAccessToken: "ya29.stub-gmail-access-token",
    })
  })
})
