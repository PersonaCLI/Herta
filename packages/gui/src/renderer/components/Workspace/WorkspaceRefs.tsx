import {
  createContext,
  type DragEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
  useContext,
  useMemo,
  useRef,
} from "react";

/** What becomes of a file dragged over the chat: the composer's intake
 *  (useAttachmentIntake.ts). */
export interface DropTarget {
  readonly onDragEnter: (e: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (e: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (e: DragEvent<HTMLElement>) => void;
  readonly onDrop: (e: DragEvent<HTMLElement>) => void;
}

interface WorkspaceRefsValue {
  readonly composerRef: RefObject<HTMLFormElement>;
  readonly overlayRef: RefObject<HTMLDivElement>;
  readonly sendButtonRef: RefObject<HTMLButtonElement>;
  /** Set by the composer, asked by the pane around it. */
  readonly dropTarget: MutableRefObject<DropTarget | null>;
}

const Ctx = createContext<WorkspaceRefsValue | null>(null);

export function WorkspaceRefsProvider(props: {
  readonly children: ReactNode;
}): JSX.Element {
  const composerRef = useRef<HTMLFormElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const sendButtonRef = useRef<HTMLButtonElement>(null);
  const dropTarget = useRef<DropTarget | null>(null);
  // ONE value object for the provider's life. A fresh `{…}` per render made
  // every consumer — Conversation and Composer among them — re-render whenever
  // this provider's parent did (a sidebar-search keystroke, the sidebar
  // collapsing, Settings opening), straight past their `memo` (perf audit
  // 2026-09-20). The refs themselves never change identity.
  const value = useMemo(
    () => ({ composerRef, overlayRef, sendButtonRef, dropTarget }),
    [],
  );
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

/**
 * The chat's pane. A file dropped anywhere on it goes to the composer (ADR
 * 0033 amendment 2026-12-29): only the message box took one before, and one
 * let go a little above it did nothing.
 */
export function WorkspacePane(props: {
  readonly className: string;
  readonly children: ReactNode;
}): JSX.Element {
  const { dropTarget } = useWorkspaceRefs();
  return (
    <main
      className={props.className}
      data-testid="workspace"
      onDragEnter={(e) => dropTarget.current?.onDragEnter(e)}
      onDragOver={(e) => dropTarget.current?.onDragOver(e)}
      onDragLeave={(e) => dropTarget.current?.onDragLeave(e)}
      onDrop={(e) => dropTarget.current?.onDrop(e)}
    >
      {props.children}
    </main>
  );
}

export function useWorkspaceRefs(): WorkspaceRefsValue {
  const v = useContext(Ctx);
  if (v === null) {
    throw new Error(
      "useWorkspaceRefs must be used within a WorkspaceRefsProvider",
    );
  }
  return v;
}
