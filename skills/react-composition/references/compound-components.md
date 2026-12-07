# Compound components over one context

A widget with several parts exports a `Root` that provides a context and parts that read it. The
context holds an interface, `state`, `actions` and `meta`, and a provider decides how that state is
stored.

## Why

A single component with `renderHeader`, `showList` and `footerActions` props decides the layout for
every caller. Parts let each caller place, leave out and reorder pieces, and add its own. Because the
parts read an interface and not a store, the same parts work over local state in one screen and over
a server-synced store in another, and a button outside the visual frame can still act on the state as
long as it sits inside the provider.

## Wrong

State trapped inside the component; the page cannot put a submit button in its own footer.

```tsx
export function Uploader({
  onUpload,
  showList,
}: {
  onUpload: (files: File[]) => void;
  showList?: boolean;
}) {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div>
      <input type="file" multiple onChange={(event) => setFiles([...(event.target.files ?? [])])} />
      {showList && files.map((file) => <p key={file.name}>{file.name}</p>)}
      <button onClick={() => onUpload(files)}>Upload</button>
    </div>
  );
}
```

## Right

```tsx
import { createContext, use, useState, type ReactNode } from 'react';

type UploaderContextValue = {
  state: { files: readonly File[]; uploading: boolean };
  actions: { add: (files: readonly File[]) => void; upload: () => void };
  meta: { inputId: string };
};

const UploaderContext = createContext<UploaderContextValue | null>(null);

function useUploader(): UploaderContextValue {
  const value = use(UploaderContext);
  if (value === null) throw new Error('Uploader parts must be inside <Uploader.Root>');
  return value;
}

/** Local state; another provider could keep the same interface over a server store. */
function Root({
  inputId,
  onUpload,
  children,
}: {
  inputId: string;
  onUpload: (files: readonly File[]) => Promise<void>;
  children: ReactNode;
}) {
  const [files, setFiles] = useState<readonly File[]>([]);
  const [uploading, setUploading] = useState(false);
  const value: UploaderContextValue = {
    state: { files, uploading },
    actions: {
      add: (added) => setFiles((old) => [...old, ...added]),
      upload: () => {
        setUploading(true);
        void onUpload(files).finally(() => setUploading(false));
      },
    },
    meta: { inputId },
  };
  return <UploaderContext value={value}>{children}</UploaderContext>;
}

function Picker({ label }: { label: string }) {
  const { actions, meta } = useUploader();
  return (
    <>
      <label htmlFor={meta.inputId}>{label}</label>
      <input
        id={meta.inputId}
        type="file"
        multiple
        onChange={(event) => actions.add([...(event.target.files ?? [])])}
      />
    </>
  );
}

function FileList() {
  const { state } = useUploader();
  return (
    <ul>
      {state.files.map((file) => (
        <li key={file.name}>{file.name}</li>
      ))}
    </ul>
  );
}

function Submit({ children }: { children: ReactNode }) {
  const { state, actions } = useUploader();
  return (
    <button
      type="button"
      aria-disabled={state.uploading}
      onClick={() => !state.uploading && actions.upload()}
    >
      {children}
    </button>
  );
}

export const Uploader = { Root, Picker, FileList, Submit };
```

Use: the submit button sits in the dialog's footer, outside the picker, but inside the provider.

```tsx
<Uploader.Root inputId="receipts" onUpload={uploadReceipts}>
  <Uploader.Picker label="Receipts" />
  <Uploader.FileList />
  <footer>
    <Uploader.Submit>Upload receipts</Uploader.Submit>
  </footer>
</Uploader.Root>
```

## Boundaries

- One context per widget instance. Put the provider as high as the farthest part that needs it,
  and no higher.
- The provider is the only code that knows where state lives. Parts never import the store.
- Split a context when parts that only read actions re-render on every state change and it costs
  something measurable; not before.
