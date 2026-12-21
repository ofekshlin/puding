import { EventEmitter } from "events";
import WebSocket from "ws";
import { ProxyGateway } from "./proxy.gateway";
import { UserAccessEvents } from "../auth/user-access-events";
import { ConnectionEvents } from "../credentials/connection-events";
import { ProfileEvents } from "../profile/profile-events";

class FakeClient extends EventEmitter {
  readyState: number = WebSocket.OPEN;
  sent: any[] = [];
  closedWith?: [number, string];

  send(payload: string) {
    this.sent.push(JSON.parse(payload));
  }

  close(code: number, reason: string) {
    this.closedWith = [code, reason];
    this.readyState = WebSocket.CLOSED;
  }
}

describe("ProxyGateway profile_changed", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("notifies and closes only the affected user's live sockets on profile change", async () => {
    const accessEvents = new UserAccessEvents();
    const connectionEvents = new ConnectionEvents();
    const profileEvents = new ProfileEvents();

    const createSession = jest.fn().mockReturnValue({
      sessionId: "s1",
      sendSetup: jest.fn(),
      sendClientContent: jest.fn(),
      sendAudio: jest.fn(),
      destroy: jest.fn(),
    });
    const authenticate = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        user: { id: "u1", email: "a@x.dev", role: "user", status: "approved" },
      })
      .mockResolvedValueOnce({
        ok: true,
        user: { id: "u2", email: "b@x.dev", role: "user", status: "approved" },
      });

    const gateway = new ProxyGateway(
      { createSession } as any,
      {
        getMaxSocketsPerUser: () => 5,
        getGeminiApiKey: () => "gem-key",
      } as any,
      { registerSession: jest.fn(), disconnectSession: jest.fn() } as any,
      { authenticate } as any,
      accessEvents,
      connectionEvents,
      profileEvents,
    );

    const client1 = new FakeClient();
    const client2 = new FakeClient();
    const req = { url: "/?token=t", socket: { remoteAddress: "127.0.0.1" } };

    await gateway.handleConnection(client1 as any, req as any);
    await gateway.handleConnection(client2 as any, req as any);

    profileEvents.changed("u1");

    expect(client1.sent).toEqual([{ type: "profile_changed" }]);
    expect(client2.sent).toEqual([]);
    expect(client1.closedWith).toBeUndefined();

    jest.advanceTimersByTime(250);
    expect(client1.closedWith).toEqual([1012, "Profile changed"]);
    expect(client2.closedWith).toBeUndefined();
  });
});
