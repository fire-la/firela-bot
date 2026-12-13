/**
 * Unit tests for relay OAuth session helpers
 */

import { describe, it, expect, vi, afterEach } from "vitest"
import { initiateRelayAuth } from "./relay.js"
import { initiateGmailRelayAuth } from "./gmail.js"

describe("relay OAuth session initiation", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe("initiateRelayAuth", () => {
    it("sends Authorization Bearer header on POST /api/connect/session", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              session_id: "sess-123",
              provider: "discord",
              expires_at: 1_700_000_000,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      vi.stubGlobal("fetch", fetchMock)

      const result = await initiateRelayAuth(
        "https://relay.example.com",
        "discord",
        "rk_test_secret_key",
        "challenge-abc",
      )

      expect(result).toEqual({
        sessionId: "sess-123",
        authorizeUrl: "https://relay.example.com/connect/discord?session=sess-123",
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe("https://relay.example.com/api/connect/session")
      expect(init.method).toBe("POST")
      expect(init.headers).toEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer rk_test_secret_key",
      })
      expect(JSON.parse(String(init.body))).toEqual({
        provider: "discord",
        code_challenge: "challenge-abc",
        code_challenge_method: "S256",
      })
    })

    it("throws before calling fetch when apiKey is empty", async () => {
      const fetchMock = vi.fn()
      vi.stubGlobal("fetch", fetchMock)

      await expect(
        initiateRelayAuth("https://relay.example.com", "gmail", "", "challenge-abc"),
      ).rejects.toThrow("Relay API key is required to create gmail connect session")

      expect(fetchMock).not.toHaveBeenCalled()
    })

    it("throws on non-OK HTTP status such as 401", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
        ),
      )

      await expect(
        initiateRelayAuth(
          "https://relay.example.com",
          "gmail",
          "rk_wrong",
          "challenge-abc",
        ),
      ).rejects.toThrow("Failed to create gmail connect session: 401")
    })

    it("throws when relay response has success=false", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ success: false }), { status: 200 }),
        ),
      )

      await expect(
        initiateRelayAuth(
          "https://relay.example.com",
          "gmail",
          "rk_test",
          "challenge-abc",
        ),
      ).rejects.toThrow("Failed to create gmail connect session")
    })
  })

  describe("initiateGmailRelayAuth", () => {
    it("passes apiKey as Bearer token and provider=gmail on POST /api/connect/session", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              session_id: "gmail-sess-456",
              provider: "gmail",
              expires_at: 1_700_000_000,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      vi.stubGlobal("fetch", fetchMock)

      const result = await initiateGmailRelayAuth(
        "https://relay.example.com",
        "rk_gmail_key",
        "pkce-challenge-xyz",
      )

      expect(result).toEqual({
        sessionId: "gmail-sess-456",
        authorizeUrl: "https://relay.example.com/connect/gmail?session=gmail-sess-456",
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe("https://relay.example.com/api/connect/session")
      expect(init.method).toBe("POST")
      expect(init.headers).toEqual({
        "Content-Type": "application/json",
        Authorization: "Bearer rk_gmail_key",
      })
      expect(JSON.parse(String(init.body))).toEqual({
        provider: "gmail",
        code_challenge: "pkce-challenge-xyz",
        code_challenge_method: "S256",
      })
    })
  })
})
