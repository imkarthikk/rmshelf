// Dev-only primitive gallery at /__kit (see src/index.jsx). Not in production builds.
import { useState } from "react";
import { Upload, FolderPlus, Trash2, Search, Ellipsis, Download, FolderOpen, List, LayoutGrid, Sun, Moon, Monitor, Settings, LogOut, User, Plus } from "lucide-react";
import {
  Button, Input, Textarea, Field, Select, Switch, Checkbox, Tabs, TabsContent, SegmentedControl, Badge, Count,
  Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter, Table, tableMuted, Skeleton,
  EmptyState, Avatar, Kbd, Banner, Dialog, Sheet, FormDialog, ConfirmDialog, DropdownMenu, MenuItem, MenuLabel,
  MenuSeparator, MenuRadioGroup, MenuRadioItem, MenuSub, Popover, Tooltip, toast, PageHeader, PageContainer, useTheme,
} from "../../components/ui";
import "../../tokens.scss";
import "../../components/ui/buttons.scss";
import { LibraryHeroArt, PairTabletArt, EmptyListArt } from "../../components/illustrations";
import s from "./Kit.module.scss";

const Row = ({ title, children }) => (
  <section className={s.section}>
    <h2 className={s.h}>{title}</h2>
    <div className={s.row}>{children}</div>
  </section>
);

export default function Kit() {
  const [theme, setTheme] = useTheme();
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [sw, setSw] = useState(true);
  const [cb, setCb] = useState("indeterminate");
  const [view, setView] = useState("list");
  const [sel, setSel] = useState("pdf");
  const nameError = name && /[/\\]/.test(name) ? "Names cannot contain / or \\." : null;

  const create = () => {
    setBusy(true);
    setTimeout(() => { setBusy(false); setDialog(null); toast.success(`Created “${name || "Untitled"}”.`); }, 900);
  };

  return (
    <div className={s.shell}>
      <main className={s.panel}>
        <PageHeader
          title="UI kit"
          lede="Every primitive, every state. Dev builds only."
          actions={<>
            <SegmentedControl aria-label="Theme" iconOnly value={theme} onValueChange={(v) => setTheme(v)} options={[
              { value: "light", label: "Light", icon: Sun }, { value: "dark", label: "Dark", icon: Moon }, { value: "system", label: "System", icon: Monitor },
            ]} />
            <Button variant="outline"><FolderPlus strokeWidth={1.5} />New folder</Button>
            <Button><Upload strokeWidth={1.5} />Upload</Button>
          </>}
          tabs={<Tabs aria-label="Sections" defaultValue="a" tabs={[{ value: "a", label: "Members" }, { value: "b", label: "Activity" }]} />}
        />
        <PageContainer>
          <Row title="Button variants: primary, secondary, ghost, destructive, link">
            <Button><Upload strokeWidth={1.5} />Upload</Button>
            <Button variant="secondary"><FolderPlus strokeWidth={1.5} />New folder</Button>
            <Button variant="ghost">Cancel</Button>
            <Button variant="destructive"><Trash2 strokeWidth={1.5} />Delete</Button>
            <Button variant="link">Learn more</Button>
          </Row>
          <Row title="Sizes: sm 28 · default 32 · lg 40, and states">
            <Button size="sm"><Plus strokeWidth={1.5} />New user</Button>
            <Button data-kit="btn-default"><Plus strokeWidth={1.5} />New user</Button>
            <Button size="lg"><Plus strokeWidth={1.5} />New user</Button>
            <Button variant="secondary" disabled>Disabled</Button>
            <Button busy>Saving</Button>
          </Row>
          <Row title="Icon buttons: btn-icon at each size">
            <Tooltip label="Search" shortcut="⌘K"><Button variant="ghost" size="icon-sm" aria-label="Search"><Search strokeWidth={1.5} /></Button></Tooltip>
            <Tooltip label="More"><Button variant="ghost" size="icon" aria-label="More"><Ellipsis strokeWidth={1.5} /></Button></Tooltip>
            <Tooltip label="Download"><Button variant="secondary" size="icon" aria-label="Download"><Download strokeWidth={1.5} /></Button></Tooltip>
            <Tooltip label="Upload"><Button size="icon-lg" aria-label="Upload"><Upload strokeWidth={1.5} /></Button></Tooltip>
          </Row>
          <Row title='Plain markup: <button className="btn btn-secondary btn-sm"> (same look, for files that cannot import the kit)'>
            <button type="button" className="btn btn-secondary btn-sm"><Download strokeWidth={1.5} />Download</button>
            <button type="button" className="btn btn-ghost btn-sm"><FolderPlus strokeWidth={1.5} />Move</button>
            <button type="button" className="btn btn-outline-danger btn-sm"><Trash2 strokeWidth={1.5} />Delete</button>
          </Row>
          <Row title="Inputs">
            <Field label="Folder name" hint="Shown on the tablet."><Input placeholder="Untitled" data-kit="input" /></Field>
            <Field label="Email" error="Enter a valid email."><Input defaultValue="karthik@" /></Field>
            <Field label="Disabled"><Input disabled defaultValue="Read only" /></Field>
            <Field label="Type">
              <Select value={sel} onValueChange={setSel} options={[{ value: "pdf", label: "PDF" }, { value: "epub", label: "EPUB" }, { value: "rm", label: "Notebook" }, { value: "x", label: "Disabled", disabled: true }]} />
            </Field>
            <Field label="Small select"><Select size="sm" placeholder="Pick one" options={[{ value: "a", label: "One" }, { value: "b", label: "Two" }]} /></Field>
            <Field label="Note" className={s.wide}><Textarea placeholder="Write something…" /></Field>
          </Row>
          <Row title="Switch and checkbox">
            <label className={s.inline}><Switch checked={sw} onCheckedChange={setSw} data-kit="switch" />Sync on</label>
            <label className={s.inline}><Switch />Off</label>
            <label className={s.inline}><Switch disabled />Disabled</label>
            <Checkbox label="Indeterminate" checked={cb} onCheckedChange={setCb} data-kit="checkbox" />
            <Checkbox label="Checked" defaultChecked />
            <Checkbox label="Unchecked" />
            <Checkbox label="Disabled" disabled />
          </Row>
          <Row title="Tabs and segmented control">
            <Tabs aria-label="Demo" defaultValue="files" tabs={[{ value: "files", label: "Files" }, { value: "trash", label: "Trash" }, { value: "off", label: "Disabled", disabled: true }]}>
              <TabsContent value="files" />
              <TabsContent value="trash" />
            </Tabs>
            <SegmentedControl aria-label="View" iconOnly value={view} onValueChange={setView} options={[{ value: "list", label: "List", icon: List }, { value: "grid", label: "Grid", icon: LayoutGrid }]} />
          </Row>
          <Row title="Badges, count, kbd, avatar">
            <Badge variant="default">Default</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge>Admin</Badge>
            <Badge variant="destructive">Failed</Badge>
            <Badge variant="info">Syncing</Badge>
            <Badge variant="success">Online</Badge>
            <Badge variant="warning">Pending</Badge>
            <Badge variant="neutral">Offline</Badge>
            <Count value={3} /><Count value={240} />
            <Kbd>⌘K</Kbd>
            <Avatar name="Karthik Kamalakannan" size={16.25} />
            <Avatar name="admin@example.com" />
            <Avatar name="Ada" size={32} />
          </Row>
          <Row title="Banners">
            <Banner className={s.wide} title="Two passcode resets are waiting." action={<Button size="sm" variant="outline">Review</Button>}>Approve them to let the tablets sign in.</Banner>
            <Banner className={s.wide} variant="success">Storage moved. Your files are on S3 now.</Banner>
            <Banner className={s.wide} variant="warning">The tablet has not synced in 3 days.</Banner>
            <Banner className={s.wide} variant="error" title="That didn't work.">Check your connection and try again.</Banner>
          </Row>
          <Row title="Card">
            <Card className={s.wide}>
              <CardHeader>
                <CardTitle>Recent files</CardTitle>
                <CardDescription>Synced in the last 7 days.</CardDescription>
                <CardAction><Button size="sm" variant="ghost">View all</Button></CardAction>
              </CardHeader>
              <CardContent>
                <Table data-kit="table">
                  <thead><tr><th><Checkbox aria-label="Select all" /></th><th>Name</th><th>Size</th><th>Modified</th></tr></thead>
                  <tbody>
                    <tr><td><Checkbox aria-label="Select" /></td><td>Field Guide.epub</td><td className={tableMuted}>2.4 KB</td><td className={tableMuted}>Today, 2:20 PM</td></tr>
                    <tr data-state="selected"><td><Checkbox aria-label="Select" checked /></td><td>Q4 Planning.pdf</td><td className={tableMuted}>2.5 KB</td><td className={tableMuted}>Yesterday</td></tr>
                    <tr><td><Checkbox aria-label="Select" /></td><td>Reading List.pdf</td><td className={tableMuted}>1.8 KB</td><td className={tableMuted}>Nov 28</td></tr>
                  </tbody>
                </Table>
              </CardContent>
              <CardFooter><Button size="sm" variant="outline">Download</Button></CardFooter>
            </Card>
          </Row>
          <Row title="Skeleton">
            <div className={s.stack}><Skeleton style={{ height: 28, width: 227 }} /><Skeleton style={{ height: 28, width: 180 }} /><Skeleton style={{ height: 28, width: 200 }} /></div>
          </Row>
          <Row title="Faux UI illustrations (components/illustrations.jsx)">
            <div className={s.art}><LibraryHeroArt /></div>
            <div className={s.art}><PairTabletArt code="seobejhg" /></div>
            <EmptyListArt icon={<Plus size={18} strokeWidth={1.5} />} />
          </Row>
          <Row title="Empty state">
            <EmptyState className={s.wide} icon={FolderOpen} title="This folder is empty." action={<Button><Upload strokeWidth={1.5} />Upload</Button>}>
              No files yet. Upload a PDF or EPUB, or pair a tablet.
            </EmptyState>
            <EmptyState className={s.wide} icon={Trash2} title="Trash is empty." />
          </Row>
          <Row title="Overlays">
            <Button variant="outline" onClick={() => setDialog("form")}>Form dialog</Button>
            <Button variant="outline" onClick={() => setDialog("confirm")}>Confirm dialog</Button>
            <Button variant="outline" onClick={() => setDialog("info")}>Plain dialog</Button>
            <Button variant="outline" onClick={() => setDialog("sheet")}>Sheet (right)</Button>
            <Button variant="outline" onClick={() => setDialog("left")}>Sheet (left)</Button>
            <DropdownMenu trigger={<Button variant="outline">Menu</Button>}>
              <MenuLabel>admin@example.com</MenuLabel>
              <MenuItem icon={User}>Account</MenuItem>
              <MenuItem icon={Settings} shortcut="⌘,">Settings</MenuItem>
              <MenuSub label="Theme" icon={Sun}>
                <MenuRadioGroup value={theme} onValueChange={setTheme}>
                  <MenuRadioItem value="light" icon={Sun}>Light</MenuRadioItem>
                  <MenuRadioItem value="dark" icon={Moon}>Dark</MenuRadioItem>
                  <MenuRadioItem value="system" icon={Monitor}>System</MenuRadioItem>
                </MenuRadioGroup>
              </MenuSub>
              <MenuItem disabled icon={Download}>Disabled</MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={LogOut}>Log out</MenuItem>
            </DropdownMenu>
            <Popover trigger={<Button variant="outline">Popover</Button>}>
              <Field label="Share link"><Input readOnly value="https://rmshelf.local/s/3f9a" /></Field>
            </Popover>
          </Row>
          <Row title="Toasts">
            <Button variant="secondary" onClick={() => toast.success("Uploaded 3 files.")}>Success</Button>
            <Button variant="secondary" onClick={() => toast.error("Upload failed. The file is larger than 1 GB.")}>Error</Button>
            <Button variant="secondary" onClick={() => toast.warning("That item no longer exists.")}>Warning</Button>
            <Button variant="secondary" onClick={() => toast.info("Tablet paired.")}>Info</Button>
            <Button variant="secondary" onClick={() => toast("Moved to Trash.", { action: { label: "Undo", onClick: () => toast.success("Restored.") } })}>With action</Button>
            <Button variant="secondary" onClick={() => toast.promise(new Promise((r) => setTimeout(() => r(true), 1500)), { pending: "Uploading 2 files…", success: { render: ({ data }) => (data ? "Uploaded 2 files." : "Upload stopped.") }, error: "Upload failed." })}>Promise</Button>
          </Row>
        </PageContainer>
      </main>

      <FormDialog
        open={dialog === "form"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="New folder"
        description="Create a folder in All files."
        submitLabel="Create folder"
        busy={busy}
        disabled={!!nameError}
        onSubmit={create}
      >
        <Field label="Name" error={nameError}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled" /></Field>
      </FormDialog>
      <ConfirmDialog
        open={dialog === "confirm"}
        onOpenChange={(o) => !o && setDialog(null)}
        title="Delete 3 files?"
        description="They move to Trash. You can restore them for 30 days."
        onSubmit={() => { setDialog(null); toast("Moved to Trash.", { action: { label: "Undo", onClick: () => {} } }); }}
      />
      <Dialog open={dialog === "info"} onOpenChange={(o) => !o && setDialog(null)} title="Pairing code" description="Enter this code on the tablet." footer={<Button onClick={() => setDialog(null)}>Done</Button>}>
        <p style={{ fontFamily: "var(--font-mono)", fontSize: 26, margin: 0, textAlign: "center" }}>K7Q-2MX</p>
      </Dialog>
      <Sheet open={dialog === "sheet"} onOpenChange={(o) => !o && setDialog(null)} title="Q4 Planning.pdf" description="2.5 KB · Today, 2:20 PM" />
      <Sheet side="left" open={dialog === "left"} onOpenChange={(o) => !o && setDialog(null)} title="rM Shelf" />
    </div>
  );
}
