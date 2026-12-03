import {useState} from "react";
import { toast } from "react-toastify";
import { Alert, Button, Form, Modal } from "react-bootstrap";
import { LuPencil, LuPlus, LuSearch, LuShieldCheck, LuShieldOff, LuTrash2, LuUsers } from "react-icons/lu";

import { useSWR } from "../../lib/swr";
import UserProfileModal from "./UserProfileModal";
import NewUserModal from "./NewUserModal";
import apiService from "../../services/api.service";
import EmptyState from "../../components/EmptyState";
import { EmptyListArt } from "../../components/illustrations";
import s from "../Integrations/settings.module.scss";

const shortDate = (d) => new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const userListUrl = "users";

const NewUser = 1;
const UpdateUser = 2;

export default function UserList() {
  const { data: userList, error, loading, mutate: refresh } = useSWR(userListUrl);
  const [ state, setState ] = useState({showModal: 0, modalUser: null});
  const [query, setQuery] = useState("");
  const [off2fa, setOff2fa] = useState(null); // user whose 2FA the admin is turning off
  const [offBusy, setOffBusy] = useState(false);
  const [offErr, setOffErr] = useState(null);

  function openModal(index) {
    let user = userList[index];
    setState({
      showModal: UpdateUser,
      modalUser: user,
    });
  }

  function closeModal() {
    setState({
      showModal: 0,
      modalUser: null,
    });
  }

  const head = (
    <>
      <header className={s.head}>
        <h1>Members</h1>
        <Button variant="primary" className={s.addBtn} onClick={() => setState({ showModal: NewUser })}>
          <LuPlus size={18} /> New user
        </Button>
      </header>
      <p className={s.lede}>People who can sign in to this rM Shelf and pair a tablet.</p>
    </>
  );

  if (loading) {
    return (
      <>
        {head}
        <div className={s.toolbar} style={{ height: 40 }} />
        <div className={`${s.colHead} ${s.memberCols}`}>
          <span>Name</span><span className={s.cell}>Role</span><span className={s.cell}>Added</span><span />
        </div>
        <ul className={s.list} style={{ borderTop: 0 }} aria-busy="true" aria-label="Loading members">
          {[160, 120, 140].map((w) => (
            <li key={w} className={`${s.row} ${s.skel}`}>
              <span className={s.rowMain}><span className={s.avatar} /><span className={s.text}><span style={{ width: w }} /><span style={{ width: w + 60 }} /></span></span>
            </li>
          ))}
        </ul>
      </>
    );
  }

  if (error) {
    return (
      <Alert variant="danger">
        <Alert.Heading>An Error Occurred</Alert.Heading>
        {`Error ${error.status}: ${error.statusText}`}
      </Alert>
    );
  }

  const onSave  = () => {
    closeModal();
    refresh();
  }

  const remove = async (e, id) => {
    e.preventDefault()
    e.stopPropagation()
    if (!window.confirm(`Are you sure you want to delete user: ${id}?`))
      return false

    try{
      await apiService.deleteuser(id)
      refresh()
    } catch(e){
      toast.error('Error:'+ e)
    }
  }
  // const handleSave = async e => {
  //   e.preventDefault()
  //   try {
  //     await apiService.createuser({
  //       userid: profileForm.userid,
  //       email: profileForm.email,
  //       newPassword: profileForm.password,
  //     });
  //     hide()
  //     refresh()
  //
  //   } catch (e) {
  //     setFormErrors({ error: e.toString()});
  //   }
  // }
  //
  // const handleChange = ({ target }) => {
  //   setProfileForm({ ...profileForm, [target.name]: target.value });
  // }

  const closeOff = () => { setOff2fa(null); setOffErr(null); };
  const confirmOff = async () => {
    setOffBusy(true);
    try {
      await apiService.disableUser2fa(off2fa.userid);
      toast.success(`Two-factor authentication is off for ${off2fa.email || off2fa.userid}.`);
      closeOff();
      refresh();
    } catch (e) {
      setOffErr(e.message);
    } finally {
      setOffBusy(false);
    }
  };

  const q = query.trim().toLowerCase();
  const shown = userList.filter((x) => !q || [x.userid, x.email, x.name].some((v) => v && v.toLowerCase().includes(q)));

  return (
    <>
      {head}

      {!userList.length ? (
        <EmptyState icon={<EmptyListArt icon={<LuUsers size={18} />} />} title="No users" body="Add the first person who can sign in." />
      ) : (
        <>
          <div className={s.toolbar}>
            <div className={s.search}>
              <LuSearch size={18} />
              <Form.Control type="search" name="rmshelf-member-search" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-1p-ignore data-lpignore="true" data-bwignore placeholder="Search members" aria-label="Search members" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <span className={s.count}>{userList.length} {userList.length === 1 ? "member" : "members"}</span>
          </div>
          <div className={`${s.colHead} ${s.memberCols}`}>
            <span>Name</span><span className={s.cell}>Role</span><span className={s.cell}>Added</span><span />
          </div>
          <ul className={s.list} style={{ borderTop: 0 }}>
            {shown.map((x) => {
              const label = x.name || x.Name || x.email || x.userid;
              const index = userList.indexOf(x);
              return (
                <li key={x.userid} className={`${s.row} ${s.member}`}>
                  <button type="button" className={s.rowMain} onClick={() => openModal(index)}>
                    <span className={s.avatar} aria-hidden="true">{label.charAt(0)}</span>
                    <span className={s.text}>
                      <span className={s.nameLine}>
                        <span className={s.name}>{label}</span>
                        {x.totpEnabled && (
                          <span className={s.tfa} title="Two-factor authentication is on">
                            <LuShieldCheck size={12} aria-hidden="true" /> 2FA
                          </span>
                        )}
                      </span>
                      {x.email && x.email !== label && <span className={s.sub}>{x.email}</span>}
                      {x.userid !== x.email && <span className={s.sub}>{x.userid}</span>}
                    </span>
                  </button>
                  <span className={`${s.cell} ${s.roleCell}`}>
                    <span className={`${s.pill} ${x.isAdmin ? s.admin : ""}`}>{x.isAdmin ? "Admin" : "Member"}</span>
                  </span>
                  <span className={`${s.cell} ${s.created}`}>{shortDate(x.CreatedAt)}</span>
                  <div className={s.actions}>
                    {x.totpEnabled && (
                      <button type="button" className={`btn btn-ghost btn-icon ${s.danger}`} onClick={() => setOff2fa(x)} title="Turn off 2FA" aria-label={`Turn off two-factor authentication for ${x.userid}`}>
                        <LuShieldOff size={18} />
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => openModal(index)} title="Edit" aria-label={`Edit ${x.userid}`}>
                      <LuPencil size={18} />
                    </button>
                    <button type="button" className={`btn btn-ghost btn-icon ${s.danger}`} onClick={(e) => remove(e,x.userid)} title="Delete" aria-label={`Delete ${x.userid}`}>
                      <LuTrash2 size={18} />
                    </button>
                  </div>
                </li>
              );
            })}
            {!shown.length && <li className={s.state}>No members match “{query}”.</li>}
          </ul>
        </>
      )}

      <Modal show={state.showModal === UpdateUser} onHide={closeModal} centered>
        <UserProfileModal user={state.modalUser} onSave={onSave} onClose={closeModal} headerText="Edit user" />
      </Modal>
      <Modal show={!!off2fa} onHide={offBusy ? undefined : closeOff} centered>
        <Modal.Header closeButton={!offBusy}>
          <Modal.Title className={s.modalTitle}>Turn off two-factor authentication?</Modal.Title>
        </Modal.Header>
        <Modal.Body className={s.confirmBody}>
          <p><strong>{off2fa?.email || off2fa?.userid}</strong> will sign in with only a password until they set it up again. Their recovery codes stop working.</p>
          {offErr && <div className={s.formError} role="alert">{offErr}</div>}
        </Modal.Body>
        <Modal.Footer className={s.footer}>
          <Button variant="secondary" onClick={closeOff} disabled={offBusy}>Cancel</Button>
          <Button variant="danger" onClick={confirmOff} disabled={offBusy} aria-busy={offBusy}>
            {offBusy ? "Turning off…" : "Turn off 2FA"}
          </Button>
        </Modal.Footer>
      </Modal>
      <Modal show={state.showModal === NewUser} onHide={closeModal} centered>
        <NewUserModal onSave={onSave} onClose={closeModal} />
      </Modal>
    </>
  );
}
