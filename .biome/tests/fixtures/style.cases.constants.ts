import type { SourceFixture } from "#policy/tests/fixtures/analyze.utils";

/** A style input with independent expected diagnostic source lines. */
interface StyleFixture extends SourceFixture {
  readonly name: string;
  readonly expected: ReadonlyArray<number>;
}

const styleFixtures: ReadonlyArray<StyleFixture> = [
  {
    name: "reports imported grouped styles at their owned use",
    file: "packages/ui/src/Probe.tsx",
    additionalSources: {
      "packages/ui/src/styles.ts": 'export const panel = "flex gap-2";\n',
    },
    source: `import { cn } from "@ui/css/class-name.utils";
import { panel } from "./styles";
<div className={cn(panel)} />;`,
    expected: [3],
  },
  {
    name: "rejects bypassing cn in DOM class assignments",
    source: 'element.className = "flex gap-2";',
    expected: [1],
  },
  {
    name: "checks shared style object shorthand properties",
    source: 'const className = "flex gap-2"; const props = { className };',
    expected: [1],
  },
  {
    name: "rejects direct JSX classes even when only one class is present",
    file: "packages/ui/src/Probe.tsx",
    source: '<div className="flex gap-2"><span className="block" /></div>;',
    expected: [1, 1],
  },
  {
    name: "requires the helper for expression and property class values",
    file: "packages/ui/src/Probe.tsx",
    source: `const props = { className: "flex gap-2" };
<div className={props.className} viewportClassName={value} />;`,
    expected: [1, 2, 2],
  },
  {
    name: "rejects multiple classes in one helper argument",
    source: `import { cn } from "@ui/css/class-name.utils";
cn("flex gap-2", "block");`,
    expected: [2],
  },
  {
    name: "checks arrays conditions object keys and templates",
    source: `import { cn } from "@ui/css/class-name.utils";
cn(["flex gap-2"], active && "p-2 m-2", { "text-sm font-bold": active });
cn(active ? "flex gap-2" : "block hidden");
cn(\`flex \${dynamic}\`);`,
    expected: [2, 2, 2, 3, 3, 4],
  },
  {
    name: "follows aliases and const object members used as style inputs",
    source: `import { cn as classes } from "@ui/css/class-name.utils";
const style = { panel: ["flex gap-2"] } as const;
const alias = style.panel;
classes(...alias);`,
    expected: [2],
  },
  {
    name: "follows widened constants instead of trusting literal inference",
    source: `import { cn } from "@ui/css/class-name.utils";
const panel: string = "flex gap-2";
const style: Record<string, string> = { panel };
cn(style.panel);`,
    expected: [2],
  },
  {
    name: "accepts separate classes conditional helpers and shared arrays",
    file: "packages/ui/src/Probe.tsx",
    source: `import { cn } from "@ui/css/class-name.utils";
const panel = ["flex", "gap-2"] as const;
<div className={cn(...panel, props.className, active && "block", {
  [cn("text-sm", "font-bold")]: active,
})} />;`,
    expected: [],
  },
  {
    name: "does not flag non-style messages or expected class output",
    source: `const text = "a normal sentence";
expect(result).toBe("flex gap-2");`,
    expected: [],
  },
  {
    name: "does not trust a shadowed helper or an unrelated function",
    file: "packages/ui/src/Probe.tsx",
    source: `import { cn } from "@ui/css/class-name.utils";
function render(cn: (input: string) => string) {
  return <div className={cn("flex gap-2")} />;
}
<div className={join("flex", "gap-2")} />;`,
    expected: [3, 5],
  },
  {
    name: "checks namespace imports and helper aliases",
    file: "packages/ui/src/Probe.tsx",
    source: `import * as styles from "@ui/css/class-name.utils";
const combine = styles.cn;
<div className={combine("flex gap-2")} />;`,
    expected: [3],
  },
];

/** Independent rule identity expected by the style regression tests. */
const StyleFixtureSetting = { rule: "policy/tailwind-classes" } as const;

export type { StyleFixture };
export { StyleFixtureSetting, styleFixtures };
