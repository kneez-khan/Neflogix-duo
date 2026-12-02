"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Check,
  Copy,
  FileText,
  History,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Pencil,
  RefreshCw,

  Sparkles,
  Square,
  ArrowUp,
  Boxes,
  Truck,
  Wallet,
  ShieldAlert,
  PieChart,
  Trash2,
  X,
} from "lucide-react";
import type { ChatConversation, ChatMessage } from "@/lib/chat/types";
import { chatApi, ChatApiError, streamPortalChatRequest } from "@/lib/chat/client";
import { collectLivePortalContext, getPortalStarters } from "@/lib/chat/portal-context";
import { useAuth } from "@/lib/auth";
import { useApp } from "@/lib/app-state";
import { MarkdownRenderer } from "@/components/architect/MarkdownRenderer";
import "@/app/chatbot.css";

export function PortalChatbot() {
  const pathname = usePathname();
  const { session } = useAuth();
  const { range, toast } = useApp();

  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [msgTotal, setMsgTotal] = useState(0);
  const [msgPage, setMsgPage] = useState(1);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [activeModel, setActiveModel] = useState("gemini-3.8-flash");
  const [enabled, setEnabled] = useState(true);
  const [allowDelete, setAllowDelete] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const inputId = useId();
  const lastCompositionEndAt = useRef<number | null>(null);

  const loadConversations = useCallback(async () => {
    if (!session) return;
    try {
      const res = await chatApi.listConversations(1, 20);
      setConversations(res.items);
      setActiveConvId(cur => (cur && res.items.some(i => i.id === cur) ? cur : res.items[0]?.id ?? null));
    } catch {
      /* ignore */
    }
  }, [session]);

  const loadMessages = useCallback(async (convId: string, page = 1, prepend = false) => {
    setLoadingMsgs(true);
    setErrorMsg(null);
    try {
      const res = await chatApi.listMessages(convId, page, 30);
      setMsgTotal(res.total);
      setMsgPage(page);
      setMessages(prev => (prepend ? [...res.items, ...prev] : res.items));
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  useEffect(() => {
    if (!session || !open) return;
    void loadConversations();
    chatApi
      .getModels()
      .then(m => {
        setActiveModel(m.activeModel);
        setEnabled(m.enabled);
        setAllowDelete(m.allowConversationDelete);
      })
      .catch(() => {});
  }, [session, open, loadConversations]);

  useEffect(() => {
    setStreamText("");
    setErrorMsg(null);
    if (activeConvId) void loadMessages(activeConvId, 1, false);
    else {
      setMessages([]);
      setMsgTotal(0);
    }
  }, [activeConvId, loadMessages]);

  useEffect(() => {
    const el = feedRef.current;
    if (el && (streaming || messages.length > 0)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streamText, streaming]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!session) return null;

  const sendMessage = async (promptText: string, regenerateMessageId?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || streaming) return;

    setErrorMsg(null);
    if (!regenerateMessageId) {
      setMessages(prev => [
        ...prev,
        {
          id: `temp_${Date.now()}`,
          conversationId: activeConvId || "pending",
          role: "user",
          content: trimmed,
          createdAt: new Date().toISOString(),
        },
      ]);
      setInput("");
    }

    setStreaming(true);
    setStreamText("");
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const portalContext = await collectLivePortalContext({
        query: trimmed,
        currentRoute: pathname,
        range,
        role: session.user.role,
      });

      await streamPortalChatRequest(
        {
          conversationId: activeConvId ?? undefined,
          message: trimmed,
          regenerateMessageId,
          portalContext,
        },
        {
          onMeta(meta) {
            if (!activeConvId) setActiveConvId(meta.conversationId);
          },
          onDelta(delta) {
            setStreamText(prev => prev + delta);
          },
          onDone(payload) {
            setStreamText("");
            setStreaming(false);
            if (payload.message) {
              if (regenerateMessageId) {
                setMessages(prev => {
                  const idx = prev.findIndex(m => m.id === regenerateMessageId);
                  return [...(idx >= 0 ? prev.slice(0, idx) : prev), payload.message];
                });
              } else {
                setMessages(prev => [...prev, payload.message]);
              }
            }
            void loadConversations();
          },
          onError(err) {
            setErrorMsg(err.message);
            setStreaming(false);
            setStreamText("");
          },
        },
        ctrl.signal
      );
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setErrorMsg(e instanceof ChatApiError ? e.message : "Failed to reach MarginX AI Assistant.");
      }
      setStreaming(false);
    } finally {
      abortRef.current = null;
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleNewChat = async () => {
    if (streaming) return;
    try {
      const { conversation } = await chatApi.createConversation("Portal Chat");
      await loadConversations();
      setActiveConvId(conversation.id);
      setMessages([]);
      setShowHistory(false);
    } catch (e) {
      toast({ kind: "error", title: "Could not start chat", body: (e as Error).message });
    }
  };

  const handleDeleteConv = async (id: string) => {
    try {
      await chatApi.deleteConversation(id);
      if (activeConvId === id) {
        setActiveConvId(null);
        setMessages([]);
      }
      await loadConversations();
    } catch (e) {
      toast({ kind: "error", title: "Delete failed", body: (e as Error).message });
    }
  };

  const handleRename = async (id: string) => {
    if (!editTitle.trim()) return;
    try {
      await chatApi.renameConversation(id, editTitle.trim());
      setEditingId(null);
      await loadConversations();
    } catch (e) {
      toast({ kind: "error", title: "Rename failed", body: (e as Error).message });
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      /* ignore */
    }
  };

  const handleRegenerate = (assistantMsgId: string) => {
    const idx = messages.findIndex(m => m.id === assistantMsgId);
    if (idx <= 0) return;
    let userPrompt = "";
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        userPrompt = messages[i].content;
        break;
      }
    }
    if (userPrompt) void sendMessage(userPrompt, assistantMsgId);
  };

  const starters = getPortalStarters(pathname, session.user.role);
  const hasMoreHistory = messages.length < msgTotal;

  return (
    <>
      {!open && (
        <button
          type="button"
          className="arch-fab arch-fab-branded"
          onClick={() => setOpen(true)}
          aria-label="Open MarginX Smart Assistant"
        >
          <span className="arch-fab-glow" aria-hidden="true" />
          <img
            src="/brand/assistant-avatar.webp"
            alt=""
            width={38}
            height={38}
            className="arch-fab-logo"
          />
          <span className="arch-fab-label">MarginX AI</span>
        </button>
      )}

      {open && (
        <aside
          className={`arch-panel cb ${expanded ? "is-expanded" : ""}`}
          aria-label="MarginX Smart Assistant"
        >
          {/* Header */}
          <div className="cb-head">
            <div className="cb-id">
              <span className="cb-avatar">
                <img src="/brand/assistant-avatar.webp" alt="" width={34} height={34} />
                <i className={`cb-dot ${enabled ? "" : "off"}`} aria-hidden="true" />
              </span>
              <div className="cb-id-text">
                <b>MarginX AI</b>
                <span>{enabled ? "Online" : "Disabled"} · <span className="cb-model" title="Active model">{activeModel}</span></span>
              </div>
            </div>
            <div className="cb-tools">
              <button type="button" className={`cb-tool ${showHistory ? "on" : ""}`} onClick={() => setShowHistory(s => !s)} title="Chat history" aria-label="Toggle chat history" aria-pressed={showHistory}><History size={17} /></button>
              <button type="button" className="cb-tool" onClick={handleNewChat} disabled={streaming} title="New chat" aria-label="Start new chat"><MessageSquarePlus size={17} /></button>
              <button type="button" className="cb-tool hide-sm" onClick={() => setExpanded(e => !e)} title={expanded ? "Restore size" : "Expand"} aria-label={expanded ? "Restore chat size" : "Expand chat"}>{expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
              <button type="button" className="cb-tool" onClick={() => setOpen(false)} title="Close" aria-label="Close chatbot"><X size={18} /></button>
            </div>
          </div>

          {!enabled && (
            <div className="alert warn" style={{ margin: "10px 14px 0" }}>
              MarginX AI Assistant is currently disabled in Settings → AI &amp; Gemini.
            </div>
          )}

          {/* Conversation History Overlay */}
          {showHistory && (
            <div className="arch-panel-history">
              <div className="arch-panel-history-head">
                <b>Previous Chats</b>
                <button type="button" className="btn ghost sm" onClick={() => setShowHistory(false)}>
                  Close
                </button>
              </div>
              <div className="arch-panel-history-list">
                {conversations.length === 0 ? (
                  <p className="muted" style={{ fontSize: 13, padding: 8 }}>
                    No previous conversations yet.
                  </p>
                ) : (
                  conversations.map(c => (
                    <div key={c.id} className={`arch-conv-item ${c.id === activeConvId ? "active" : ""}`}>
                      {editingId === c.id ? (
                        <form
                          className="arch-conv-edit"
                          onSubmit={e => {
                            e.preventDefault();
                            void handleRename(c.id);
                          }}
                        >
                          <input
                            className="input"
                            style={{ height: 30, fontSize: 12.5 }}
                            value={editTitle}
                            onChange={e => setEditTitle(e.target.value)}
                            autoFocus
                          />
                          <button type="submit" className="btn ghost sm icon" aria-label="Save title">
                            <Check size={13} />
                          </button>
                          <button type="button" className="btn ghost sm icon" onClick={() => setEditingId(null)} aria-label="Cancel">
                            <X size={13} />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="arch-conv-btn"
                            onClick={() => {
                              setActiveConvId(c.id);
                              setShowHistory(false);
                            }}
                          >
                            <b>{c.title}</b>
                            <small>{c.messageCount ?? 0} messages</small>
                          </button>
                          <div className="arch-conv-tools">
                            <button
                              type="button"
                              className="btn ghost sm icon"
                              aria-label={`Rename ${c.title}`}
                              onClick={() => {
                                setEditingId(c.id);
                                setEditTitle(c.title);
                              }}
                            >
                              <Pencil size={12} />
                            </button>
                            {allowDelete && (
                              <button
                                type="button"
                                className="btn ghost sm icon"
                                aria-label={`Delete ${c.title}`}
                                onClick={() => void handleDeleteConv(c.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Messages Feed */}
          <div className="arch-feed" ref={feedRef}>
            {hasMoreHistory && activeConvId && (
              <div style={{ textAlign: "center", paddingBottom: 6 }}>
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={loadingMsgs}
                  onClick={() => void loadMessages(activeConvId, msgPage + 1, true)}
                >
                  {loadingMsgs ? "Loading…" : "Load earlier messages"}
                </button>
              </div>
            )}

            {messages.length === 0 && !streaming && (
              <div className="cb-empty">
                <img className="cb-mascot" src="/brand/assistant-mascot.webp" alt="" width={280} height={166} />
                <div className="cb-hello">
                  <h3>Hi {session.user.name.split(" ")[0]}, what should we check?</h3>
                  <p>I answer from your live portal data. Ask in English or Roman Urdu.</p>
                </div>
                <div className="cb-topics" aria-label="Topics I can help with">
                  <span><Boxes size={13} />Orders</span><span><Truck size={13} />Couriers</span><span><Wallet size={13} />Settlements</span>
                  <span><ShieldAlert size={13} />Discrepancies</span><span><PieChart size={13} />Margins</span>
                </div>
                <div className="cb-starters-label">Try asking</div>
                <div className="cb-starters">
                  {starters.map(s => (
                    <button key={s} type="button" className="cb-starter" onClick={() => void sendMessage(s)}>
                      <Sparkles size={14} />
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={m.id} className={`arch-msg arch-msg-${m.role}`}>
                <div className="arch-bubble">
                  {m.role === "user" ? (
                    <p className="arch-user-text">{m.content}</p>
                  ) : (
                    <>
                      <MarkdownRenderer content={m.content} />
                      <div className="arch-msg-foot">
                        <button type="button" className="arch-foot-btn" onClick={() => handleCopy(m.id, m.content)}>
                          {copiedId === m.id ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                        </button>
                        {idx === messages.length - 1 && !streaming && (
                          <button type="button" className="arch-foot-btn" onClick={() => handleRegenerate(m.id)}>
                            <RefreshCw size={12} /> Regenerate
                          </button>
                        )}
                        {m.model && <span className="arch-foot-meta">{m.model}</span>}
                        {m.latencyMs ? <span className="arch-foot-meta">{(m.latencyMs / 1000).toFixed(1)}s</span> : null}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ))}

            {streaming && (
              <div className="arch-msg arch-msg-assistant">
                <div className="arch-bubble arch-streaming">
                  {streamText ? (
                    <MarkdownRenderer content={streamText} />
                  ) : (
                    <div className="arch-typing" role="status" aria-label="Checking portal data">
                      <span /><span /><span />
                      <em>Checking portal data…</em>
                    </div>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="alert err" role="alert" style={{ margin: "6px 0" }}>
                <FileText size={16} style={{ flex: "none", marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  <b>Chatbot Error</b>
                  <div>{errorMsg}</div>
                </div>
              </div>
            )}
          </div>

          {/* Composer */}
          <form
            ref={formRef}
            className="cb-composer"
            onSubmit={e => {
              e.preventDefault();
              void sendMessage(input);
            }}
          >
            <div className={`cb-box ${!enabled ? "disabled" : ""}`}>
              <label htmlFor={inputId} className="visually-hidden">Ask MarginX AI Assistant</label>
              <textarea
                id={inputId}
                name="message"
                className="cb-input"
                rows={1}
                placeholder="Ask about an order, courier, discrepancy or profit…"
                value={input}
                disabled={!enabled}
                onChange={e => {
                  setInput(e.target.value);
                  e.target.style.height = "auto";
                  e.target.style.height = Math.min(e.target.scrollHeight, 140) + "px";
                }}
                onCompositionEnd={e => {
                  lastCompositionEndAt.current = e.timeStamp;
                }}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (lastCompositionEndAt.current !== null && Math.abs(e.timeStamp - lastCompositionEndAt.current) < 50) return;
                    formRef.current?.requestSubmit();
                  }
                }}
              />
              {streaming ? (
                <button type="button" className="cb-send stop" onClick={stopGeneration} aria-label="Stop generating" title="Stop">
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button type="submit" className="cb-send" disabled={!input.trim() || !enabled} aria-label="Send message" title="Send (Enter)">
                  <ArrowUp size={18} strokeWidth={2.5} />
                </button>
              )}
            </div>
            <div className="cb-foot">
              <span className="hide-sm"><kbd>Enter</kbd> to send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line</span>
              {allowDelete && activeConvId && (
                <button type="button" className="cb-clear" disabled={streaming} onClick={() => void handleDeleteConv(activeConvId)}>
                  <Trash2 size={12} /> Clear chat
                </button>
              )}
            </div>
          </form>
        </aside>
      )}
    </>
  );
}
