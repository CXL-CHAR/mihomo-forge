import {
  hasWebViewBridge,
  postDesktopMessage,
  subscribeDesktopMessages,
  type DesktopInboundMessage,
  type DesktopOutboundMessage
} from "./desktop";
import {
  hasRouterBridge,
  postRouterMessage,
  subscribeRouterMessages
} from "./router";

export const IS_ROUTER_EDITION: boolean = __ROUTER_EDITION__;

export function hasHostBridge(): boolean {
  return __ROUTER_EDITION__ ? hasRouterBridge() : hasWebViewBridge();
}

export function postHostMessage(msg: DesktopOutboundMessage): boolean {
  return __ROUTER_EDITION__ ? postRouterMessage(msg) : postDesktopMessage(msg);
}

export function subscribeHostMessages(
  handler: (msg: DesktopInboundMessage) => void
): () => void {
  return __ROUTER_EDITION__
    ? subscribeRouterMessages(handler)
    : subscribeDesktopMessages(handler);
}
