import { Injectable } from "@nestjs/common";

type ProfileListener = (userId: string) => void;

/**
 * Tells live sessions that a user's voice/language/personality profile changed
 * so open sockets reconnect and apply the updated setup.
 */
@Injectable()
export class ProfileEvents {
  private readonly listeners = new Set<ProfileListener>();

  public onChanged(listener: ProfileListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public changed(userId: string): void {
    for (const listener of this.listeners) listener(userId);
  }
}
