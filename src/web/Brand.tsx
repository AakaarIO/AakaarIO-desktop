import base from "./aakaar-mark-base.png";
import dot from "./aakaar-mark-dot.png";

const layer = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
} as const;

// Without the website's styles, so that the first screen does not have to load them.

/** The A of the logo, with its dot as a layer of its own so that it can hop. */
export function LogoMark() {
  return (
    <span
      className="ft-mark"
      aria-hidden="true"
      style={{
        position: "relative",
        display: "inline-block",
        height: "0.86em",
        aspectRatio: "1 / 1",
        flexShrink: 0,
        marginRight: "-0.02em",
      }}
    >
      <img src={base} alt="" draggable={false} style={layer} />
      <img
        src={dot}
        alt=""
        draggable={false}
        className="ft-dot"
        style={layer}
      />
    </span>
  );
}
