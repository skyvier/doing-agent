import React, { useEffect, useRef, useState } from "react";
import { Box, Text, render, useApp, useInput, useStdout } from "ink";
import TextInput from "ink-text-input";
import { azureModel, worklogAgent } from "./agent.ts";
import { Doing, totals, type Entry } from "./worklog.ts";

type Review = { changes: string[]; resolve: (approved: boolean) => void };
type Day = { today: Entry[]; entries: Entry[] };
type ChatMessage = { speaker: "You" | "Agent" | "Error"; body: string };
const clean = (value: string) => value.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

function duration(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function clockTime(value: string) {
  return new Date(value).toTimeString().slice(0, 5);
}

export function WorklogApp({ log, createChat }: {
  log: Doing;
  createChat: (approve: (changes: string[]) => Promise<boolean>, update: () => void) =>
    (prompt: string, signal?: AbortSignal) => Promise<string>;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [, resized] = useState(0);
  const [day, setDay] = useState<Day>();
  const [now, setNow] = useState(new Date());
  const [status, setStatus] = useState("");
  const [prompt, setPrompt] = useState("");
  const [conversation, setConversation] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review>();
  const [offset, setOffset] = useState(0);
  const [chatOffset, setChatOffset] = useState(0);
  const refreshVersion = useRef(0);
  const pendingPrompt = useRef<AbortController | undefined>(undefined);
  const chat = useRef<ReturnType<typeof createChat> | undefined>(undefined);

  async function refresh() {
    const version = ++refreshVersion.current;
    try {
      const [today, entries] = await Promise.all([log.todayEntries(), log.entries()]);
      if (version === refreshVersion.current) {
        setDay({ today, entries });
        setNow(new Date());
        setStatus("");
      }
    } catch (error) {
      if (version === refreshVersion.current) setStatus((error as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      const current = new Date();
      setNow(current);
      void refresh();
    }, 30_000);
    const resize = () => resized((count) => count + 1);
    stdout.on("resize", resize);
    return () => {
      refreshVersion.current++;
      clearInterval(timer);
      stdout.off("resize", resize);
    };
  }, [log, stdout]);

  async function submit(value: string) {
    const text = value.trim();
    if (!text || pendingPrompt.current) return;
    const controller = new AbortController();
    pendingPrompt.current = controller;
    setPrompt("");
    setBusy(true);
    setChatOffset(0);
    setConversation((messages) => [...messages, { speaker: "You", body: text }]);
    try {
      chat.current ??= createChat(
        (changes) => new Promise((resolve) => {
          const signal = pendingPrompt.current?.signal;
          if (!signal || signal.aborted) {
            resolve(false);
            return;
          }
          const decline = () => resolve(false);
          signal.addEventListener("abort", decline, { once: true });
          setOffset(0);
          setReview({
            changes,
            resolve: (approved) => {
              signal.removeEventListener("abort", decline);
              resolve(approved);
            },
          });
        }),
        () => { void refresh(); },
      );
      const reply = await chat.current(text, controller.signal);
      setConversation((messages) => [...messages, { speaker: "Agent", body: reply }]);
    } catch (error) {
      setConversation((messages) => [...messages, { speaker: "Error", body: (error as Error).message }]);
    } finally {
      pendingPrompt.current = undefined;
      setBusy(false);
    }
  }

  const width = Math.max(12, (stdout.columns || 80) - 4);
  const height = stdout.rows || 24;
  const rows = Math.max(2, Math.floor((height - 9) / 2));
  function displayLines(value: string, lineWidth = width) {
    return clean(value).split("\n").flatMap((line) => {
      const chars = Array.from(line);
      return chars.length ? Array.from({ length: Math.ceil(chars.length / lineWidth) },
        (_, index) => chars.slice(index * lineWidth, (index + 1) * lineWidth).join("")) : [""];
    });
  }
  const logLines = day?.today.map((entry) => {
    const closed = /(?:^|\s)@done(?=\(|\s|$)/i.test(entry.title);
    const untimed = closed || /(?:^|\s)@(todo|cancelled)(?=\(|\s|$)/i.test(entry.title);
    const state = entry.end_date ? "complete" : untimed ? "untimed" : "active";
    return {
      id: entry.id,
      state,
      time: `${clockTime(entry.date)}–${entry.end_date ? clockTime(entry.end_date) : "     "}`,
      title: clean(entry.title.replace(/(?:^|\s)@done(?:\([^)]*\))?(?=\s|$)/gi, "").trim()) || entry.title,
      section: clean(entry.section),
    };
  }) ?? [];
  const chatLines = review
    ? review.changes.flatMap((change) => displayLines(change).map((text) => ({ text, heading: false })))
    : conversation.flatMap(({ speaker, body }, index) => [
      ...(index ? [{ text: "", heading: false }] : []),
      { text: speaker === "You" ? "› You" : speaker === "Agent" ? "↳ Agent" : "! Error", heading: true },
      ...displayLines(body, width - 2).map((line) => ({ text: `  ${line}`, heading: false })),
    ]);
  const chatStart = review
    ? Math.min(chatOffset, Math.max(0, chatLines.length - rows))
    : Math.max(0, chatLines.length - rows - chatOffset);
  const logStart = Math.min(offset, Math.max(0, logLines.length - rows));
  const { completed, ongoing } = totals(day?.entries ?? [], now);
  const timeFormatter = new Intl.DateTimeFormat("en", {
    weekday: "long", month: "short", day: "numeric",
  });
  const visibleEntries = logLines.slice(logStart, logStart + rows);

  useInput((input, key) => {
    if (key.ctrl && input === "d") {
      pendingPrompt.current?.abort();
      exit();
      return;
    }
    if (review && (input === "y" || input === "n" || key.escape)) {
      setReview(undefined);
      setChatOffset(0);
      review.resolve(input === "y");
    }
    if (key.pageUp || key.pageDown) {
      const delta = key.pageDown ? rows : -rows;
      if (key.shift || review) {
        setChatOffset((current) => Math.max(0, Math.min(chatLines.length - rows, current + (review ? delta : -delta))));
      } else {
        setOffset((current) => Math.max(0, Math.min(logLines.length - rows, current + delta)));
      }
    }
  });

  return <Box flexDirection="column" paddingX={1}>
    <Text wrap="truncate"><Text bold>Doing</Text>  /  {timeFormatter.format(now)}</Text>
    <Text wrap="truncate"><Text bold>{duration(completed)}</Text> logged    <Text bold>{duration(ongoing)}</Text> in progress</Text>
    {status && <Text wrap="truncate"><Text color="red">!</Text> {clean(status)}</Text>}
    <Box flexDirection="column" borderStyle="round" paddingX={1} height={rows + 3}>
      <Text wrap="truncate"><Text bold>Today</Text>
        {logLines.length > rows && <Text>  {logStart + 1}–{logStart + visibleEntries.length} of {logLines.length}</Text>}
      </Text>
      {!visibleEntries.length && <Text>{day ? "No entries today." : "Loading Doing…"}</Text>}
      {visibleEntries.map((entry) => <Box key={entry.id}>
        <Box width={2} flexShrink={0}><Text color={entry.state === "active" ? "yellow" : entry.state === "complete" ? "green" : undefined}>
          {entry.state === "complete" ? "✓" : entry.state === "active" ? "●" : "·"}
        </Text></Box>
        <Box width={13} flexShrink={0}><Text>{entry.time}</Text></Box>
        <Box flexGrow={1} flexBasis={0} minWidth={0}>
          <Text bold={entry.state === "active"} wrap="truncate-end">{entry.title}</Text>
        </Box>
        {width >= 65 && <Box width={16} marginLeft={1} flexShrink={0} justifyContent="flex-end">
          <Text wrap="truncate-end">{entry.section}</Text>
        </Box>}
      </Box>)}
    </Box>
    <Text>PgUp/PgDn scroll {review ? "review" : "log · Shift+PgUp/PgDn scroll chat"}</Text>
    <Text bold>{review ? "Review proposed changes" : "Chat"}</Text>
    <Box flexDirection="column" height={rows}>
      {chatLines.slice(chatStart, chatStart + rows).map(({ text, heading }, index) =>
        text ? <Text key={index} bold={heading} wrap="truncate">{text}</Text> : <Box key={index} height={1} />)}
    </Box>
    {review ? <Text>Apply these changes? <Text bold>[y]</Text> Apply  <Text bold>[n]</Text> Decline</Text>
      : busy ? <Text>Working…</Text>
      : <Box><Text>Ask <Text color="cyan">›</Text> </Text>
        <TextInput value={prompt} onChange={setPrompt} onSubmit={submit} /></Box>}
  </Box>;
}

const disposableFile = process.env.DOING_AGENT_FILE;
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const log = new Doing(disposableFile);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("Run Doing Agent in an interactive terminal.");
    process.exitCode = 1;
  } else {
    render(<WorklogApp log={log} createChat={(approve, update) =>
      worklogAgent(azureModel(), log, approve, update)} />);
  }
}
