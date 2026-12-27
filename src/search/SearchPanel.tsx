import { CaseSensitive, Regex, WholeWord } from "lucide-react";
import { type KeyboardEvent, memo, type ReactNode, useEffect, useMemo, useState } from "react";
import type { FileMatches, LineMatch, SearchQuery } from "../core/bindings";
import { openFile } from "../editor/tabs";
import { FileIcon } from "../files/FileIcon";
import { nameOf, parent } from "../files/paths";
import { fail } from "../store";
import { ROW, useRows } from "../window/useRows";
import { search, setQuery, stopSearch, useSearch } from "./search";

export function SearchPanel() {
  const query = useSearch((state) => state.query);
  const problem = useSearch((state) => state.problem);
  // Closing the panel ends the search. Opening it again brings the results up to date.
  useEffect(() => {
    search();
    return stopSearch;
  }, []);
  const intoResults = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" && event.key !== "Enter") return;
    event.preventDefault();
    document.getElementById("results")?.focus();
  };
  return (
    <div className="flex h-full flex-col text-[13px]">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-line p-2" onKeyDown={intoResults}>
        <div className="flex items-center gap-0.5 rounded-[var(--radius-xs)] border border-line-strong bg-bg pr-1 focus-within:border-accent">
          <input
            data-focus
            aria-label="Search for"
            aria-invalid={!!problem}
            placeholder="Search"
            spellCheck={false}
            value={query.text}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setQuery({ text: event.target.value })}
            className="min-w-0 flex-1 bg-transparent px-2 py-1 outline-none focus-visible:shadow-none"
          />
          <Option name="match_case" title="Match upper and lower case">
            <CaseSensitive size={15} />
          </Option>
          <Option name="whole_word" title="Match whole words">
            <WholeWord size={15} />
          </Option>
          <Option name="regex" title="Use a regular expression">
            <Regex size={13} />
          </Option>
        </div>
        <Files name="include" label="Files to include" example="src, *.ts" />
        <Files name="exclude" label="Files to exclude" example="tests, *.md" />
        {problem && (
          <p role="alert" className="font-mono text-[12px] break-words whitespace-pre-wrap text-danger">
            {problem}
          </p>
        )}
      </div>
      <Results />
    </div>
  );
}

type Switch = "match_case" | "whole_word" | "regex";

function Option({ name, title, children }: { name: Switch; title: string; children: ReactNode }) {
  const on = useSearch((state) => state.query[name]);
  return (
    <button
      type="button"
      aria-label={title}
      aria-pressed={on}
      title={title}
      onClick={() => setQuery({ [name]: !on } satisfies Partial<SearchQuery>)}
      onKeyDown={(event) => event.key === "Enter" && event.stopPropagation()}
      className="grid size-5 place-items-center rounded-[var(--radius-xs)] text-muted hover:bg-line hover:text-ink aria-pressed:bg-line-strong aria-pressed:text-ink-strong"
    >
      {children}
    </button>
  );
}

function Files({ name, label, example }: { name: "include" | "exclude"; label: string; example: string }) {
  const value = useSearch((state) => state.query[name]);
  return (
    <input
      aria-label={label}
      title={`${label}. Names, folders or patterns, separated by commas: ${example}`}
      placeholder={`${label}, like ${example}`}
      spellCheck={false}
      value={value}
      onChange={(event) => setQuery({ [name]: event.target.value })}
      className="rounded-[var(--radius-xs)] border border-line bg-transparent px-2 py-0.5 text-[12px] outline-none focus:border-accent focus-visible:shadow-none"
    />
  );
}

/** The name of a file, or a line in it. */
type ResultRow = { file: FileMatches; line?: LineMatch };

function Results() {
  const files = useSearch((state) => state.files);
  const status = useSearch((state) => state.status);
  const rows = useMemo(
    () => files.flatMap((file): ResultRow[] => [{ file }, ...file.lines.map((line) => ({ file, line }))]),
    [files],
  );
  const [chosen, setAt] = useState(-1);
  const at = Math.min(chosen, rows.length - 1);
  const list = useRows(at);
  // Other results: start at the top again.
  const query = useSearch((state) => state.query);
  useEffect(() => setAt(-1), [query]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const to = list.move(event.key, rows.length);
    if (to !== undefined) setAt(to);
    else if (event.key === "Enter" && rows[at]) open(rows[at]);
    else return;
    event.preventDefault();
  };

  const lines = rows.length - files.length;
  return (
    <>
      {status !== "idle" && (
        <p role="status" className="shrink-0 px-3 py-1.5 text-[12px] text-muted">
          {status === "running" && lines === 0
            ? "Searching…"
            : status === "capped"
              ? `The first ${lines} lines. There are more: narrow the search to see them.`
              : lines === 0
                ? "Nothing found."
                : `${count(lines, "line")} in ${count(files.length, "file")}`}
        </p>
      )}
      <div
        ref={list.box}
        id="results"
        role="listbox"
        aria-label="Results"
        tabIndex={rows.length > 0 ? 0 : -1}
        aria-activedescendant={at >= list.first && at < list.last ? `result-${at}` : undefined}
        onFocus={() => at < 0 && setAt(rows[0]?.line ? 0 : 1)}
        onScroll={list.onScroll}
        onKeyDown={onKeyDown}
        className="group min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none select-none focus-visible:shadow-none"
      >
        <div className="relative" style={{ height: rows.length * ROW }}>
          {rows.slice(list.first, list.last).map((row, index) => (
            <Result
              key={list.slot(list.first + index)}
              row={row}
              index={list.first + index}
              selected={list.first + index === at}
              onChoose={setAt}
            />
          ))}
        </div>
      </div>
    </>
  );
}

const count = (number: number, what: string) => `${number} ${what}${number === 1 ? "" : "s"}`;

const open = ({ file, line }: ResultRow) => openFile(file.path, line).catch(fail);

interface ResultProps {
  row: ResultRow;
  index: number;
  selected: boolean;
  onChoose: (index: number) => void;
}

const Result = memo(function Result({ row, index, selected, onChoose }: ResultProps) {
  const { file, line } = row;
  const name = nameOf(file.path);
  return (
    <div
      id={`result-${index}`}
      role="option"
      aria-selected={selected}
      aria-label={line ? `Line ${line.line}: ${line.text}` : `${file.path}, ${count(file.lines.length, "line")}`}
      title={line ? undefined : file.path}
      onClick={() => {
        onChoose(index);
        void open(row);
      }}
      style={{ top: index * ROW, height: ROW }}
      className={`absolute inset-x-0 flex items-center gap-1.5 pr-2 hover:bg-line ${line ? "pl-7" : "pl-3"} ${
        selected ? "bg-line group-focus:bg-line-strong" : ""
      }`}
    >
      {line ? (
        <span className="truncate font-mono text-[12px] whitespace-pre text-muted">
          <Marked {...line} />
        </span>
      ) : (
        <>
          <FileIcon name={name} kind="file" open={false} />
          <span className="shrink-0 text-ink-strong">{name}</span>
          <span className="min-w-0 truncate text-[12px] text-muted">{parent(file.path)}</span>
          <span className="ml-auto text-[12px] text-muted">{file.lines.length}</span>
        </>
      )}
    </div>
  );
});

function Marked({ text, marks }: LineMatch) {
  let done = 0;
  return (
    <>
      {marks.map(([start, end]) => {
        const before = text.slice(done, start);
        done = end;
        return (
          <span key={start}>
            {before}
            <mark className="rounded-[2px] bg-accent/30 text-ink-strong">{text.slice(start, end)}</mark>
          </span>
        );
      })}
      {text.slice(done)}
    </>
  );
}
