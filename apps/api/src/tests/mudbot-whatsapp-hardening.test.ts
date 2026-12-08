import { describe, it, expect, vi } from "vitest";
import { BaileysLinkedTransport } from "../services/messaging/whatsapp/baileys-linked.transport.js";

describe("Mudbot-Inspired WhatsApp Transport Hardening", () => {
  it("rejects invalid recipient phone numbers with INVALID_RECIPIENT", async () => {
    const transport = new BaileysLinkedTransport();
    const res = await transport.dispatch({
      accountId: "acc-1",
      sessionJson: "{}",
      to: "abc",
      type: "text",
      text: "Hello"
    });
    expect(res.success).toBe(false);
    expect(res.errorCode).toBe("INVALID_RECIPIENT");
  });

  it("returns MEDIA_UNAVAILABLE when media file does not exist", async () => {
    const transport = new BaileysLinkedTransport();
    // Inject a mock socket so it reaches media validation
    (transport as unknown as { sockets: Map<string, unknown> }).sockets.set("acc-1", {
      sendMessage: async () => ({ key: { id: "msg-1" } })
    });

    const res = await transport.dispatch({
      accountId: "acc-1",
      sessionJson: "{}",
      to: "+15551234567",
      type: "image",
      filePath: "/nonexistent/path/image.jpg",
      caption: "Test"
    });
    expect(res.success).toBe(false);
    expect(res.errorCode).toBe("MEDIA_UNAVAILABLE");
  });

  it("serializes operations per account sequentially while allowing independent accounts", async () => {
    const transport = new BaileysLinkedTransport();
    const order: string[] = [];

    (transport as unknown as { sockets: Map<string, unknown> }).sockets.set("acc-1", {
      sendMessage: async () => {
        order.push("acc-1-start");
        await new Promise((r) => setTimeout(r, 20));
        order.push("acc-1-end");
        return { key: { id: "m1" } };
      }
    });
    (transport as unknown as { sockets: Map<string, unknown> }).sockets.set("acc-2", {
      sendMessage: async () => {
        order.push("acc-2-start");
        await new Promise((r) => setTimeout(r, 5));
        order.push("acc-2-end");
        return { key: { id: "m2" } };
      }
    });

    const [r1, r2, r3] = await Promise.all([
      transport.dispatch({ accountId: "acc-1", sessionJson: "{}", to: "+15551111111", type: "text", text: "1" }),
      transport.dispatch({ accountId: "acc-1", sessionJson: "{}", to: "+15552222222", type: "text", text: "2" }),
      transport.dispatch({ accountId: "acc-2", sessionJson: "{}", to: "+15553333333", type: "text", text: "3" })
    ]);

    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);
    expect(r3.success).toBe(true);
    // acc-1 first send must finish before acc-1 second send starts
    expect(order.indexOf("acc-1-end")).toBeLessThan(order.lastIndexOf("acc-1-start"));
  });

  it("handles connect and disconnect actions via executeSelfHostedWaJob in worker", async () => {
    const { executeSelfHostedWaJob } = await import(
      "../services/messaging/whatsapp/self-hosted-processor.js"
    );
    const connectCalls: string[] = [];
    const disconnectCalls: string[] = [];
    const mockAdapter = {
      connect: async (id: string) => {
        connectCalls.push(id);
        return { status: "QR_PENDING" as const };
      },
      disconnect: async (id: string) => {
        disconnectCalls.push(id);
      },
      sendText: async () => ({ success: true }),
      sendImage: async () => ({ success: true }),
      sendVideo: async () => ({ success: true }),
      sendDocument: async () => ({ success: true })
    };
    const mockRedis = {
      set: async () => "OK" as const,
      del: async () => 1
    };

    await executeSelfHostedWaJob(
      { id: "j1", data: { action: "connect", accountId: "acc-1" }, moveToDelayed: async () => {} },
      { redis: mockRedis, adapter: mockAdapter }
    );
    await executeSelfHostedWaJob(
      { id: "j2", data: { action: "disconnect", accountId: "acc-1" }, moveToDelayed: async () => {} },
      { redis: mockRedis, adapter: mockAdapter }
    );

    expect(connectCalls).toEqual(["acc-1"]);
    expect(disconnectCalls).toEqual(["acc-1"]);
  });

  it("skips sending with NOT_ON_WHATSAPP when sock.onWhatsApp reports number does not exist", async () => {
    const transport = new BaileysLinkedTransport();
    (transport as unknown as { sockets: Map<string, unknown> }).sockets.set("acc-1", {
      onWhatsApp: async () => [{ exists: false }],
      sendMessage: async () => ({ key: { id: "should-not-send" } })
    });

    const res = await transport.dispatch({
      accountId: "acc-1",
      sessionJson: "{}",
      to: "+15559998888",
      type: "text",
      text: "Hello"
    });
    expect(res.success).toBe(false);
    expect(res.skipped).toBe(true);
    expect(res.errorCode).toBe("NOT_ON_WHATSAPP");
  });

  it("maps receipt status transitions DELIVERED -> READ and never downgrades READ", async () => {
    const { prisma } = await import("@leadflow/database");
    const transport = new BaileysLinkedTransport();

    const findSpy = vi.spyOn(prisma.message, "findFirst");
    const updateSpy = vi.spyOn(prisma.message, "update").mockResolvedValue({} as never);

    // SENT -> DELIVERED
    findSpy.mockResolvedValueOnce({ id: "m1", status: "SENT" } as never);
    const r1 = await transport.applyReceiptStatus("wa-msg-1", "DELIVERED");
    expect(r1).toEqual({ updated: true, status: "DELIVERED" });
    expect(updateSpy).toHaveBeenCalledTimes(1);

    // DELIVERED -> READ
    findSpy.mockResolvedValueOnce({ id: "m1", status: "DELIVERED" } as never);
    const r2 = await transport.applyReceiptStatus("wa-msg-1", "READ");
    expect(r2).toEqual({ updated: true, status: "READ" });
    expect(updateSpy).toHaveBeenCalledTimes(2);

    // READ must NOT downgrade to DELIVERED
    findSpy.mockResolvedValueOnce({ id: "m1", status: "READ" } as never);
    const r3 = await transport.applyReceiptStatus("wa-msg-1", "DELIVERED");
    expect(r3).toEqual({ updated: false, status: "READ" });
    expect(updateSpy).toHaveBeenCalledTimes(2);
  });
});
