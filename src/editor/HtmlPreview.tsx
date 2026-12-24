import { useEffect, useState } from "react";
import { SandboxFrame, type FrameHandlers } from "./SandboxFrame";

export function HtmlPreview({ source, path, ...rest }: FrameHandlers & { source: string; path: string; dark: boolean; zoom: number }) {
  // The page restarts when its text changes, so wait for a pause in the typing (or in the AI's writing).
  const [text, setText] = useState(source);
  useEffect(() => { const id = window.setTimeout(() => setText(source), 400); return () => window.clearTimeout(id); }, [source]);
  return <SandboxFrame key={path} source={text} path={path} title={path} {...rest} />;
}
