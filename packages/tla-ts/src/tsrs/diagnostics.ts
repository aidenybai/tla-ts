import type { DiagnosticResponse } from "tsrs/proto";
import type { SourceFile } from "./nodes";

interface MessageChain {
  messageText: string;
  category: number;
  code: number;
  next?: MessageChain[];
}

const getChain = (data: DiagnosticResponse): MessageChain => ({
  messageText: data.text,
  category: data.category,
  code: data.code,
  ...(data.messageChain === undefined || data.messageChain.length === 0
    ? {}
    : { next: data.messageChain.map(getChain) }),
});

export interface Diagnostic {
  file: SourceFile | undefined;
  start: number | undefined;
  length: number | undefined;
  category: number;
  code: number;
  messageText: string | MessageChain;
  relatedInformation: Diagnostic[] | undefined;
}

const createRelated = (
  related: readonly DiagnosticResponse[],
  getFile: (name: string) => SourceFile | undefined,
) => {
  const diagnostics: Diagnostic[] = [];
  for (const data of related) diagnostics.push(createDiagnostic(data, getFile));
  return diagnostics;
};

export const createDiagnostic = (
  data: DiagnosticResponse,
  getFile: (name: string) => SourceFile | undefined,
): Diagnostic => {
  const file = data.fileName === undefined ? undefined : getFile(data.fileName);
  const chain = getChain(data);
  return {
    file,
    start: data.fileName === undefined ? undefined : data.pos,
    length: data.fileName === undefined ? undefined : data.end - data.pos,
    category: data.category,
    code: data.code,
    messageText: chain.next === undefined ? data.text : chain,
    relatedInformation:
      data.relatedInformation === undefined
        ? undefined
        : createRelated(data.relatedInformation, getFile),
  };
};

export const flattenDiagnosticMessageText = (
  message: string | MessageChain | undefined,
  newLine: string,
  indent = 0,
): string => {
  if (message === undefined || typeof message === "string") return message ?? "";
  const start = indent === 0 ? "" : newLine + "  ".repeat(indent);
  const rest = (message.next ?? []).map((inner) =>
    flattenDiagnosticMessageText(inner, newLine, indent + 1),
  );
  return `${start}${message.messageText}${rest.join("")}`;
};
