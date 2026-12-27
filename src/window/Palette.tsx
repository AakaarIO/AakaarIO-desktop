import { useState } from "react";
import { type Action, isAvailable, run } from "../action";
import { actions } from "../actions";
import { Picker } from "./Picker";

export function Palette() {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/);
  const found = actions.filter(({ title }) =>
    words.every((word) => title.toLowerCase().includes(word)),
  );
  // What can be done now comes first, then titles with a word that starts with the first one typed.
  const starts = ({ title }: Action) => ` ${title.toLowerCase()}`.includes(` ${words[0]}`);
  const rank = (action: Action) => (isAvailable(action) ? 0 : 2) + (starts(action) ? 0 : 1);
  found.sort((a, b) => rank(a) - rank(b));
  return (
    <Picker
      label="Type a command"
      query={query}
      onQuery={setQuery}
      choices={found.map((action) => ({
        id: action.id,
        title: action.title,
        key: action.key,
        disabled: !isAvailable(action),
        run: () => run(action),
      }))}
    />
  );
}
