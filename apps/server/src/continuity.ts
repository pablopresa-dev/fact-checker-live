import { randomBytes } from "node:crypto";
import type { ClientMsg, ServerMsg } from "@fcl/shared";
import type { WebSocket } from "ws";
import { config } from "./config.ts";
import { Budget, type Network } from "./limits.ts";
import { Session } from "./session.ts";

type Outgoing = (ServerMsg & { revision?: number; resume?: string; resumed?: boolean; through?: number })
  | { type: "ack"; seq: number } | { type: "reset_ack" };

type Hello = Extract<ClientMsg, { type: "hello" }> & { resume?: string; since?: number };

/** Keep the same in-memory session briefly across an interrupted transport. No transcript copy or disk storage. */
export class Connections {
  private live = new Map<string, Conversation>();
  private waiting = new Set<Conversation>();

  attach(ws: WebSocket, hello: Hello, net: Network) {
    const previous = hello.resume && this.live.get(hello.resume);
    const chat = previous || new Conversation(hello.resume !== undefined, net);
    if (chat.key) this.live.set(chat.key, chat);
    this.waiting.delete(chat);
    clearTimeout(chat.expiry);
    chat.connect(ws, net, hello, !!previous);
    return chat;
  }

  detach(ws: WebSocket, chat: Conversation, code: number) {
    if (chat.ws !== ws) return;
    chat.ws = undefined;
    if (!chat.key || code === 1000 || code === 1001 || code > 4000) return this.drop(chat);
    this.waiting.add(chat);
    chat.expiry = setTimeout(() => this.drop(chat), 60_000).unref();
    if (this.waiting.size > 32) this.drop(this.waiting.values().next().value!);
  }

  private drop(chat: Conversation) {
    clearTimeout(chat.expiry);
    this.waiting.delete(chat);
    this.live.delete(chat.key);
    chat.session.close();
  }

  stop() {
    for (const chat of this.live.values()) this.drop(chat);
  }
}

export class Conversation {
  ws?: WebSocket;
  expiry?: NodeJS.Timeout;
  readonly session: Session;
  readonly key: string;
  private readonly budget: Budget;
  private through = -1;
  private revision = 0;
  private changes = new Map<string, number>();
  private resumed = false;

  constructor(optIn: boolean, net: Network) {
    this.key = optIn ? randomBytes(32).toString("hex") : "";
    this.budget = new Budget(net);
    this.session = new Session(msg => {
      if (msg.type === "ready" && this.key) {
        this.send({ ...msg, resume: this.key, resumed: this.resumed, through: this.through });
      } else if (msg.type === "claim" && this.key) {
        this.changes.set(msg.claim.id, ++this.revision);
        this.send({ ...msg, revision: this.revision });
      } else this.send(msg);
    }, undefined, {
      budget: this.budget,
      today: process.env.SESSION_TODAY,
      onTimes: times => {
        if (config.verifyTimings) console.log(`[claim] ${JSON.stringify(times)}`);
      },
    });
  }

  connect(ws: WebSocket, net: Network, hello: Hello, resumed: boolean) {
    this.ws?.terminate();
    this.ws = ws;
    this.resumed = resumed;
    this.budget.net = net;
    this.session.handle({ type: "hello", mode: hello.mode, locale: hello.locale ?? this.session.locale });
    if (resumed) this.session.refresh(id => (this.changes.get(id) ?? 0) > (hello.since ?? 0));
  }

  private send(msg: Outgoing) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  handle(msg: ClientMsg) {
    if (msg.type === "reset") {
      this.changes.clear();
      this.session.handle(msg);
      if (this.key) this.send({ type: "reset_ack" });
      return;
    }
    if (this.key && (msg.type === "text_input" || (msg.type === "transcript" && msg.kind === "final"))) {
      if (msg.seq > this.through) {
        this.session.handle(msg);
        this.through = msg.seq;
      }
      this.send({ type: "ack", seq: this.through });
    } else this.session.handle(msg);
  }
}
