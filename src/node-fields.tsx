import { NumericInput } from "@moritzbrantner/ui";
import type { WorkflowWorkbenchInspectorFieldRenderer as Renderer } from "@moritzbrantner/workflow-editor/react";

export type Finish = { name: string; colour: string };

const vector: Renderer = ({ value, field, readOnly, onChange }) => {
  const axes = field.renderer === "rgba" ? "RGBA" : "XYZ";
  const values = Array.isArray(value) ? value : [];
  if (values.length !== axes.length) return <span>Select one node to edit this vector.</span>;
  return (
    <div className="r077-vector">
      {Array.from(axes).map((axis, index) => (
        <label key={axis}>{axis}
          <NumericInput aria-label={field.label + " " + axis}
            disabled={readOnly} value={values[index] ?? null} step={.1} smallStep={.01}
            {...(field.min === undefined ? {} : { min: field.min })} {...(field.max === undefined ? {} : { max: field.max })}
            onValueChange={(next: number | null) => {
              if (next === null || !Number.isFinite(next)) return;
              const updated = [...values];
              updated[index] = next;
              onChange(updated);
            }} />
        </label>
      ))}
    </div>
  );
};

export function nodeFields(finishes: readonly Finish[]) {
  const stockFinish: Renderer = ({ field, value, readOnly, onChange }) => {
    const index = typeof value === "number" ? value : -1;
    return (
      <label className="r077-finish">
        <span style={{ backgroundColor: finishes[index]?.colour }} />
        <select aria-label={field.label} disabled={readOnly} value={index} onChange={event => onChange(Number(event.target.value))}>
          {!finishes[index] && <option value={index} disabled>Choose a finish</option>}
          {finishes.map((item, id) => <option key={item.name} value={id}>{item.name}</option>)}
        </select>
      </label>
    );
  };
  return { fields: { xyz: vector, rgba: vector, stockFinish } };
}

const colours = ["#80a4cb", "#69ad98", "#c79a67", "#9985ba", "#60a4b9", "#c48394", "#96a75a"];
export function categoryColour(name: string) {
  const hash = Array.from(name).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
  return colours[hash % colours.length] ?? "#80a4cb";
}
