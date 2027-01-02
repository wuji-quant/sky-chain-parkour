import { useEffect, useState } from 'react';
import {
  AVATAR_PRESETS,
  CAPE_COLOR_PRESETS,
  type AvatarPresetId,
} from '../network/authClient';
import { sanitizeNickname } from '../network/moderation';
import { useAuthStore } from '../store/authStore';
import './account.css';

export type AccountModalTab = 'login' | 'register' | 'forgot' | 'profile' | 'upgrade' | 'friends' | 'safety';

export interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: AccountModalTab;
  t?: (key: string, fallback?: string) => string;
}

const ACHIEVEMENT_LABELS: Record<string, string> = {
  first_summit: '初次登顶',
  flawless_climb: '无瑕攀登',
  altitude_100: '百米云端',
  endless_200: '无尽两百米',
  chase_first_win: '追逐首胜',
  chase_master: '追逐大师',
  team_climber: '铁链同行',
};

function formatSec(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--';
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return m > 0 ? `${m}:${s}` : `${s}s`;
}

export function AccountModal({ open, onClose, initialTab, t }: AccountModalProps) {
  const tr = (key: string, fallback: string) => (t ? t(key, fallback) : fallback);

  const user = useAuthStore((s) => s.user);
  const isGuest = useAuthStore((s) => s.isGuest);
  const loading = useAuthStore((s) => s.loading);
  const error = useAuthStore((s) => s.error);
  const blocks = useAuthStore((s) => s.blocks);
  const friends = useAuthStore((s) => s.friends);
  const clearError = useAuthStore((s) => s.clearError);
  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const loginAsGuest = useAuthStore((s) => s.loginAsGuest);
  const upgradeGuest = useAuthStore((s) => s.upgradeGuest);
  const requestPasswordReset = useAuthStore((s) => s.requestPasswordReset);
  const resetPassword = useAuthStore((s) => s.resetPassword);
  const logout = useAuthStore((s) => s.logout);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const fetchFriends = useAuthStore((s) => s.fetchFriends);
  const addFriend = useAuthStore((s) => s.addFriend);
  const removeFriend = useAuthStore((s) => s.removeFriend);
  const unblockUser = useAuthStore((s) => s.unblockUser);

  const [tab, setTab] = useState<AccountModalTab>(initialTab ?? (user ? 'profile' : 'login'));
  const [notice, setNotice] = useState('');
  const [localError, setLocalError] = useState('');

  // Login form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form
  const [regEmail, setRegEmail] = useState('');
  const [regNickname, setRegNickname] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Forgot / Reset Password form
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotFriendCode, setForgotFriendCode] = useState('');
  const [issuedResetCode, setIssuedResetCode] = useState('');
  const [resetCodeInput, setResetCodeInput] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');

  // Profile edit form
  const [profileNick, setProfileNick] = useState('');
  const [profileAvatar, setProfileAvatar] = useState<AvatarPresetId>('adventurer_amber');
  const [profileCape, setProfileCape] = useState('#d4a853');

  // Guest upgrade form
  const [upgradeEmail, setUpgradeEmail] = useState('');
  const [upgradePassword, setUpgradePassword] = useState('');
  const [upgradeNickname, setUpgradeNickname] = useState('');

  // Friends form
  const [friendQuery, setFriendQuery] = useState('');

  // Delete Account double-confirm dialog
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');

  useEffect(() => {
    if (!open) return;
    clearError();
    setLocalError('');
    setNotice('');
    setShowDeleteConfirm(false);
    setDeleteConfirmText('');
    setDeletePassword('');
    if (initialTab) {
      setTab(initialTab);
    } else {
      setTab(user ? 'profile' : 'login');
    }
  }, [open, initialTab, user?.id]);

  useEffect(() => {
    if (user) {
      setProfileNick(user.nickname);
      setProfileAvatar(user.avatar_id);
      setProfileCape(user.cape_color);
      setUpgradeNickname(user.nickname);
    }
  }, [user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (open && user && tab === 'friends') {
      void fetchFriends().catch(() => {});
    }
  }, [open, user, tab, fetchFriends]);

  if (!open) return null;

  const activePreset = AVATAR_PRESETS.find((a) => a.id === (user?.avatar_id ?? profileAvatar)) ?? AVATAR_PRESETS[1];
  const displayError = localError || error;

  function switchTab(next: AccountModalTab) {
    clearError();
    setLocalError('');
    setNotice('');
    setTab(next);
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    try {
      await login(loginEmail.trim(), loginPassword);
      setLoginPassword('');
      setTab('profile');
      setNotice(tr('account.loginSuccess', '登录成功，欢迎回到云端！'));
    } catch {
      // store error handles display
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    const nickCheck = sanitizeNickname(regNickname, true);
    if (!nickCheck.ok) {
      setLocalError(nickCheck.reason || tr('account.invalidNickname', '昵称格式不正确或包含敏感词。'));
      return;
    }
    try {
      await register(regEmail.trim(), regPassword, nickCheck.value);
      setRegPassword('');
      setTab('profile');
      setNotice(tr('account.registerSuccess', '注册成功！云端档案已创建。'));
    } catch {
      // store error handles display
    }
  }

  async function handleGuest() {
    setLocalError('');
    setNotice('');
    try {
      await loginAsGuest();
      setTab('profile');
      setNotice(tr('account.guestSuccess', '已进入游客试玩模式，随时可绑定邮箱升级正式账号！'));
    } catch {
      // store error handles display
    }
  }

  async function handleUpgrade(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    if (upgradeNickname.trim()) {
      const nickCheck = sanitizeNickname(upgradeNickname, true);
      if (!nickCheck.ok) {
        setLocalError(nickCheck.reason || tr('account.invalidNickname', '昵称无效。'));
        return;
      }
    }
    try {
      await upgradeGuest(upgradeEmail.trim(), upgradePassword, upgradeNickname.trim() || undefined);
      setUpgradePassword('');
      setTab('profile');
      setNotice(tr('account.upgradeSuccess', '升级成功！所有游客战绩与记录已完整保留。'));
    } catch {
      // store error handles display
    }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    try {
      const res = await requestPasswordReset(forgotEmail.trim(), forgotFriendCode.trim() || undefined);
      if (res.resetCode) {
        setIssuedResetCode(res.resetCode);
        setResetCodeInput(res.resetCode);
      }
      setNotice(res.message);
    } catch {
      // store error
    }
  }

  async function handleResetConfirm(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    try {
      await resetPassword(forgotEmail.trim(), resetCodeInput.trim(), resetNewPassword);
      setResetNewPassword('');
      setResetCodeInput('');
      setIssuedResetCode('');
      setTab('login');
      setLoginEmail(forgotEmail.trim());
      setNotice(tr('account.resetDone', '密码已重置，请使用新密码登录。'));
    } catch {
      // store error
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    const nickCheck = sanitizeNickname(profileNick, true);
    if (!nickCheck.ok) {
      setLocalError(nickCheck.reason || tr('account.invalidNickname', '昵称无效。'));
      return;
    }
    try {
      await updateProfile({
        nickname: nickCheck.value,
        avatar_id: profileAvatar,
        cape_color: profileCape,
      });
      setNotice(tr('account.profileSaved', '个人资料已同步至云端。'));
    } catch {
      // store error
    }
  }

  async function handleAddFriend(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    if (!friendQuery.trim()) return;
    try {
      const added = await addFriend(friendQuery.trim());
      setFriendQuery('');
      setNotice(`${tr('account.friendAdded', '已添加好友')}：${added.nickname}`);
    } catch {
      // store error
    }
  }

  async function handleCopyFriendCode() {
    if (!user?.friend_code) return;
    try {
      await navigator.clipboard.writeText(user.friend_code);
      setNotice(tr('account.friendCodeCopied', '好友码已复制'));
    } catch {
      setNotice(`${tr('account.friendCodeLabel', '好友码')}：${user.friend_code}`);
    }
  }

  async function handleConfirmDelete(e: React.FormEvent) {
    e.preventDefault();
    setLocalError('');
    setNotice('');
    try {
      await deleteAccount(deleteConfirmText.trim(), isGuest ? undefined : deletePassword);
      setShowDeleteConfirm(false);
      setDeleteConfirmText('');
      setDeletePassword('');
      setTab('login');
      setNotice(tr('account.deletedNotice', '账号及所有云端数据已永久删除。'));
    } catch {
      // store error
    }
  }

  return (
    <div
      className="scp-modal-backdrop"
      data-testid="account-modal"
      role="dialog"
      aria-modal="true"
      aria-label={tr('account.title', '账号中心')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="scp-modal">
        <div className="scp-modal-header">
          <h3 className="scp-modal-title">
            {user ? tr('account.cloudProfile', '云端账号与档案') : tr('account.title', '账号登录与注册')}
          </h3>
          <button
            type="button"
            className="scp-close-btn"
            data-testid="account-modal-close"
            onClick={onClose}
          >
            {tr('common.close', '关闭')}
          </button>
        </div>

        <div className="scp-modal-body">
          {displayError && (
            <div className="scp-alert scp-alert-error" role="alert" data-testid="account-error">
              {displayError}
            </div>
          )}
          {notice && (
            <div className="scp-alert scp-alert-success" data-testid="account-notice">
              {notice}
            </div>
          )}

          {!user ? (
            <>
              <div className="scp-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'login'}
                  data-testid="account-tab-login"
                  onClick={() => switchTab('login')}
                >
                  {tr('account.login', '登录')}
                </button>
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'register'}
                  data-testid="account-tab-register"
                  onClick={() => switchTab('register')}
                >
                  {tr('account.register', '注册账号')}
                </button>
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'forgot'}
                  data-testid="account-tab-forgot"
                  onClick={() => switchTab('forgot')}
                >
                  {tr('account.forgotPassword', '找回密码')}
                </button>
              </div>

              {tab === 'login' && (
                <form className="scp-form" onSubmit={handleLogin}>
                  <div className="scp-field">
                    <label htmlFor="scp-login-email">{tr('account.email', '电子邮箱')}</label>
                    <input
                      id="scp-login-email"
                      type="email"
                      required
                      autoComplete="email"
                      className="scp-input"
                      data-testid="login-email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="player@example.com"
                    />
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-login-password">{tr('account.password', '密码')}</label>
                    <input
                      id="scp-login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      className="scp-input"
                      data-testid="login-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                  <button
                    type="submit"
                    className="scp-btn-primary"
                    disabled={loading}
                    data-testid="login-submit"
                  >
                    {loading ? tr('common.loading', '请稍候…') : tr('account.loginSubmit', '登录账号')}
                  </button>
                </form>
              )}

              {tab === 'register' && (
                <form className="scp-form" onSubmit={handleRegister}>
                  <div className="scp-field">
                    <label htmlFor="scp-reg-email">{tr('account.email', '电子邮箱')}</label>
                    <input
                      id="scp-reg-email"
                      type="email"
                      required
                      autoComplete="email"
                      className="scp-input"
                      data-testid="register-email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="you@example.com"
                    />
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-reg-nick">{tr('account.nickname', '玩家昵称（2-16字，全服唯一）')}</label>
                    <input
                      id="scp-reg-nick"
                      type="text"
                      required
                      minLength={2}
                      maxLength={16}
                      className="scp-input"
                      data-testid="register-nickname"
                      value={regNickname}
                      onChange={(e) => setRegNickname(e.target.value)}
                      placeholder={tr('account.nicknamePlaceholder', '输入你的云端昵称')}
                    />
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-reg-pw">{tr('account.passwordMin', '密码（至少 8 位）')}</label>
                    <input
                      id="scp-reg-pw"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      className="scp-input"
                      data-testid="register-password"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="至少 8 位字符"
                    />
                  </div>
                  <button
                    type="submit"
                    className="scp-btn-primary"
                    disabled={loading}
                    data-testid="register-submit"
                  >
                    {loading ? tr('common.loading', '请稍候…') : tr('account.registerSubmit', '创建免费云端账号')}
                  </button>
                </form>
              )}

              {tab === 'forgot' && (
                <div className="scp-form">
                  <form className="scp-form" onSubmit={handleForgot}>
                    <div className="scp-field">
                      <label htmlFor="scp-forgot-email">{tr('account.email', '注册邮箱')}</label>
                      <input
                        id="scp-forgot-email"
                        type="email"
                        required
                        className="scp-input"
                        data-testid="forgot-email"
                        value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)}
                        placeholder="you@example.com"
                      />
                    </div>
                    <div className="scp-field">
                      <label htmlFor="scp-forgot-code">
                        {tr('account.recoveryFriendCode', '好友码 / 恢复密钥（个人资料中的 SKYxxxxxx）')}
                      </label>
                      <input
                        id="scp-forgot-code"
                        type="text"
                        className="scp-input"
                        data-testid="forgot-friend-code"
                        value={forgotFriendCode}
                        onChange={(e) => setForgotFriendCode(e.target.value)}
                        placeholder="SKYXXXXXX"
                      />
                    </div>
                    <button
                      type="submit"
                      className="scp-btn-secondary"
                      disabled={loading}
                      data-testid="forgot-submit"
                    >
                      {tr('account.getResetCode', '获取重置码')}
                    </button>
                  </form>

                  {issuedResetCode && (
                    <div className="scp-alert scp-alert-info" data-testid="issued-reset-code">
                      {tr('account.resetCodeIssued', '一次性重置码')}：<strong>{issuedResetCode}</strong>
                    </div>
                  )}

                  <form className="scp-form" onSubmit={handleResetConfirm}>
                    <div className="scp-field">
                      <label htmlFor="scp-reset-code">{tr('account.resetCode', '重置码')}</label>
                      <input
                        id="scp-reset-code"
                        type="text"
                        required
                        className="scp-input"
                        data-testid="reset-code-input"
                        value={resetCodeInput}
                        onChange={(e) => setResetCodeInput(e.target.value)}
                        placeholder="输入 8 位重置码"
                      />
                    </div>
                    <div className="scp-field">
                      <label htmlFor="scp-reset-pw">{tr('account.newPassword', '新密码（至少 8 位）')}</label>
                      <input
                        id="scp-reset-pw"
                        type="password"
                        required
                        minLength={8}
                        className="scp-input"
                        data-testid="reset-new-password"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                      />
                    </div>
                    <button
                      type="submit"
                      className="scp-btn-primary"
                      disabled={loading}
                      data-testid="reset-confirm-submit"
                    >
                      {tr('account.confirmReset', '确认重置密码')}
                    </button>
                  </form>
                </div>
              )}

              <div className="scp-divider">{tr('common.or', '或')}</div>
              <button
                type="button"
                className="scp-btn-secondary"
                style={{ width: '100%' }}
                disabled={loading}
                data-testid="account-guest-btn"
                onClick={handleGuest}
              >
                {tr('account.guestTrial', '一键游客试玩（自动保存云端战绩，随时可绑定升级）')}
              </button>
            </>
          ) : (
            <>
              <div className="scp-profile-banner" data-testid="account-profile-banner">
                <span
                  className="scp-avatar-badge"
                  style={{ background: user.cape_color }}
                  title={activePreset.nameZh}
                >
                  {activePreset.symbol}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong data-testid="account-display-nickname" style={{ fontSize: 17 }}>
                      {user.nickname}
                    </strong>
                    {isGuest ? (
                      <span className="scp-pill scp-pill-gold" data-testid="account-guest-badge">
                        {tr('account.guestBadge', '游客试玩')}
                      </span>
                    ) : (
                      <span className="scp-pill scp-pill-emerald" data-testid="account-verified-badge">
                        {tr('account.registeredBadge', '云端正式号')}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: '#cfc9be', marginTop: 3 }}>
                    {user.email ? user.email : tr('account.guestHint', '尚未绑定邮箱，建议升级以跨设备同步')} ·{' '}
                    <span>
                      {tr('account.friendCode', '好友码')}:{' '}
                      <strong data-testid="account-friend-code">{user.friend_code}</strong>
                    </span>
                  </div>
                </div>
                <div className="scp-row-actions">
                  <button
                    type="button"
                    className="scp-btn-ghost"
                    data-testid="copy-friend-code-btn"
                    onClick={handleCopyFriendCode}
                  >
                    {tr('common.copy', '复制码')}
                  </button>
                  <button
                    type="button"
                    className="scp-btn-ghost"
                    data-testid="account-logout-btn"
                    onClick={() => void logout()}
                  >
                    {tr('account.logout', '退出登录')}
                  </button>
                </div>
              </div>

              <div className="scp-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'profile'}
                  data-testid="account-tab-profile"
                  onClick={() => switchTab('profile')}
                >
                  {tr('account.tabProfile', '资料与战绩')}
                </button>
                {isGuest && (
                  <button
                    type="button"
                    role="tab"
                    className="scp-tab"
                    aria-selected={tab === 'upgrade'}
                    data-testid="account-tab-upgrade"
                    onClick={() => switchTab('upgrade')}
                  >
                    {tr('account.tabUpgrade', '绑定升级')}
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'friends'}
                  data-testid="account-tab-friends"
                  onClick={() => switchTab('friends')}
                >
                  {tr('account.tabFriends', '好友')} ({friends.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  className="scp-tab"
                  aria-selected={tab === 'safety'}
                  data-testid="account-tab-safety"
                  onClick={() => switchTab('safety')}
                >
                  {tr('account.tabSafety', '安全与注销')}
                </button>
              </div>

              {tab === 'profile' && (
                <>
                  <div className="scp-stats-grid" data-testid="account-stats-grid">
                    <div className="scp-stat-card">
                      <span>{tr('stats.bestAltitude', '最高海拔')}</span>
                      <strong>{user.best_altitude.toFixed(1)}m</strong>
                    </div>
                    <div className="scp-stat-card">
                      <span>{tr('stats.bestSummit', '最快登顶')}</span>
                      <strong>{formatSec(user.best_summit_sec)}</strong>
                    </div>
                    <div className="scp-stat-card">
                      <span>{tr('stats.bestEndless', '无尽纪录')}</span>
                      <strong>{user.best_endless_altitude.toFixed(1)}m</strong>
                    </div>
                    <div className="scp-stat-card">
                      <span>{tr('stats.chaseWins', '追逐胜场 (AI/联机)')}</span>
                      <strong>
                        {user.solo_chase_wins} / {user.online_chase_wins}
                      </strong>
                    </div>
                  </div>

                  {user.achievements.length > 0 && (
                    <div style={{ marginBottom: 14 }}>
                      <div style={{ fontSize: 12.5, color: '#d8d2c6', marginBottom: 6 }}>
                        {tr('stats.achievements', '已解锁成就')}
                      </div>
                      <div className="scp-achievements" data-testid="account-achievements">
                        {user.achievements.map((id) => (
                          <span key={id} className="scp-pill scp-pill-gold">
                            ★ {ACHIEVEMENT_LABELS[id] ?? id}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <form className="scp-form" onSubmit={handleSaveProfile}>
                    <div className="scp-field">
                      <label htmlFor="scp-prof-nick">{tr('account.nickname', '玩家昵称')}</label>
                      <input
                        id="scp-prof-nick"
                        type="text"
                        required
                        minLength={2}
                        maxLength={16}
                        className="scp-input"
                        data-testid="profile-nickname-input"
                        value={profileNick}
                        onChange={(e) => setProfileNick(e.target.value)}
                      />
                    </div>

                    <div className="scp-field">
                      <label>{tr('account.avatarPreset', '行者头像预设')}</label>
                      <div className="scp-avatar-grid">
                        {AVATAR_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className="scp-avatar-option"
                            aria-pressed={profileAvatar === preset.id}
                            data-testid={`avatar-preset-${preset.id}`}
                            onClick={() => {
                              setProfileAvatar(preset.id);
                              setProfileCape(preset.defaultCape);
                            }}
                          >
                            <span
                              className="scp-avatar-badge scp-avatar-badge-sm"
                              style={{ background: preset.defaultCape }}
                            >
                              {preset.symbol}
                            </span>
                            <span>{preset.nameZh}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="scp-field">
                      <label>{tr('account.capeColor', '披风配色')}</label>
                      <div className="scp-cape-swatches">
                        {CAPE_COLOR_PRESETS.map((hex, idx) => (
                          <button
                            key={hex}
                            type="button"
                            className="scp-cape-swatch"
                            style={{ background: hex }}
                            aria-label={`Cape ${hex}`}
                            aria-pressed={profileCape.toLowerCase() === hex.toLowerCase()}
                            data-testid={`cape-swatch-${idx}`}
                            onClick={() => setProfileCape(hex)}
                          />
                        ))}
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="scp-btn-primary"
                      disabled={loading}
                      data-testid="profile-save-btn"
                    >
                      {loading ? tr('common.saving', '保存中…') : tr('account.saveProfile', '保存云端资料')}
                    </button>
                  </form>
                </>
              )}

              {tab === 'upgrade' && isGuest && (
                <form className="scp-form" onSubmit={handleUpgrade}>
                  <div className="scp-alert scp-alert-info">
                    {tr(
                      'account.upgradeDesc',
                      '绑定电子邮箱和密码后，当前游客账号的登顶记录、海拔成就与好友列表将 100% 原地保留！'
                    )}
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-upg-email">{tr('account.email', '绑定邮箱')}</label>
                    <input
                      id="scp-upg-email"
                      type="email"
                      required
                      className="scp-input"
                      data-testid="upgrade-email"
                      value={upgradeEmail}
                      onChange={(e) => setUpgradeEmail(e.target.value)}
                      placeholder="you@example.com"
                    />
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-upg-nick">{tr('account.nickname', '正式昵称（可保持不变）')}</label>
                    <input
                      id="scp-upg-nick"
                      type="text"
                      minLength={2}
                      maxLength={16}
                      className="scp-input"
                      data-testid="upgrade-nickname"
                      value={upgradeNickname}
                      onChange={(e) => setUpgradeNickname(e.target.value)}
                    />
                  </div>
                  <div className="scp-field">
                    <label htmlFor="scp-upg-pw">{tr('account.passwordMin', '设置密码（至少 8 位）')}</label>
                    <input
                      id="scp-upg-pw"
                      type="password"
                      required
                      minLength={8}
                      className="scp-input"
                      data-testid="upgrade-password"
                      value={upgradePassword}
                      onChange={(e) => setUpgradePassword(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="scp-btn-primary"
                    disabled={loading}
                    data-testid="upgrade-submit"
                  >
                    {loading ? tr('common.saving', '升级中…') : tr('account.upgradeSubmit', '立即升级正式账号')}
                  </button>
                </form>
              )}

              {tab === 'friends' && (
                <div className="scp-form">
                  <form className="scp-row-actions" onSubmit={handleAddFriend}>
                    <input
                      type="text"
                      className="scp-input"
                      style={{ flex: 1, minWidth: 160 }}
                      data-testid="friend-add-input"
                      value={friendQuery}
                      onChange={(e) => setFriendQuery(e.target.value)}
                      placeholder={tr('account.friendPlaceholder', '输入好友码 (SKY...) 或昵称')}
                    />
                    <button
                      type="submit"
                      className="scp-btn-primary"
                      disabled={loading || !friendQuery.trim()}
                      data-testid="friend-add-btn"
                    >
                      {tr('account.addFriend', '添加好友')}
                    </button>
                  </form>

                  {friends.length === 0 ? (
                    <div className="scp-empty-state">
                      {tr('account.noFriends', '暂无好友。分享你的好友码或输入好友昵称即可添加！')}
                    </div>
                  ) : (
                    <div className="scp-list" data-testid="friends-list">
                      {friends.map((f) => (
                        <div key={f.user_id} className="scp-list-row" data-testid={`friend-row-${f.user_id}`}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span
                              className="scp-avatar-badge scp-avatar-badge-sm"
                              style={{ background: f.cape_color }}
                            >
                              {(AVATAR_PRESETS.find((p) => p.id === f.avatar_id) ?? AVATAR_PRESETS[1]).symbol}
                            </span>
                            <div>
                              <strong>{f.nickname}</strong>
                              <div style={{ fontSize: 12, color: '#c8c4bc' }}>
                                {f.friend_code} · {tr('stats.bestAltitude', '最高')} {f.best_altitude.toFixed(1)}m ·{' '}
                                {tr('stats.bestSummit', '登顶')} {formatSec(f.best_summit_sec)}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="scp-btn-ghost"
                            data-testid={`friend-remove-${f.user_id}`}
                            onClick={() => void removeFriend(f.user_id)}
                          >
                            {tr('common.remove', '移除')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'safety' && (
                <div>
                  <div style={{ marginBottom: 14 }}>
                    <h4 style={{ margin: '0 0 8px', fontSize: 14.5, color: '#ffda93' }}>
                      {tr('safety.blocklistTitle', '已屏蔽玩家列表')} ({blocks.length})
                    </h4>
                    {blocks.length === 0 ? (
                      <div className="scp-empty-state">
                        {tr('safety.noBlocks', '你当前没有屏蔽任何玩家。在排行榜或联机大厅中可随时一键屏蔽或举报。')}
                      </div>
                    ) : (
                      <div className="scp-list" data-testid="blocklist">
                        {blocks.map((b) => (
                          <div key={b.id} className="scp-list-row">
                            <div>
                              <strong>{b.blocked_nickname || b.blocked_user_id}</strong>
                              {b.reason && <div style={{ fontSize: 12, color: '#c8c4bc' }}>{b.reason}</div>}
                            </div>
                            <button
                              type="button"
                              className="scp-btn-ghost"
                              data-testid={`unblock-btn-${b.id}`}
                              onClick={() => void unblockUser(b.id)}
                            >
                              {tr('safety.unblock', '解除屏蔽')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="scp-danger-zone" data-testid="delete-account-section">
                    <h4>{tr('safety.dangerZone', '危险操作：永久删除账号与全部云端数据')}</h4>
                    <p>
                      {tr(
                        'safety.deleteDesc',
                        '此操作将立即且不可逆地删除你的账号、个人资料、登顶/无尽/追逐战绩、排行榜排名、好友与屏蔽记录。符合 Google Play 与 Steam 账号注销合规规范。'
                      )}
                    </p>
                    {!showDeleteConfirm ? (
                      <button
                        type="button"
                        className="scp-btn-danger"
                        data-testid="delete-account-open-btn"
                        onClick={() => {
                          clearError();
                          setLocalError('');
                          setShowDeleteConfirm(true);
                        }}
                      >
                        {tr('safety.deleteOpenBtn', '申请永久注销账号')}
                      </button>
                    ) : (
                      <form
                        className="scp-confirm-dialog"
                        data-testid="delete-account-dialog"
                        onSubmit={handleConfirmDelete}
                      >
                        <strong style={{ color: '#ffb8c0', fontSize: 14 }}>
                          {tr('safety.deleteDoubleConfirm', '二次确认：永久删除后无法恢复')}
                        </strong>
                        {!isGuest && (
                          <div className="scp-field">
                            <label htmlFor="scp-del-pw">{tr('account.currentPassword', '请输入当前登录密码')}</label>
                            <input
                              id="scp-del-pw"
                              type="password"
                              required
                              className="scp-input"
                              data-testid="delete-password-input"
                              value={deletePassword}
                              onChange={(e) => setDeletePassword(e.target.value)}
                              placeholder="••••••••"
                            />
                          </div>
                        )}
                        <div className="scp-field">
                          <label htmlFor="scp-del-confirm">
                            {tr('safety.typeDeleteHint', '请输入 DELETE 以确认永久删除')}
                          </label>
                          <input
                            id="scp-del-confirm"
                            type="text"
                            required
                            className="scp-input"
                            data-testid="delete-confirm-input"
                            value={deleteConfirmText}
                            onChange={(e) => setDeleteConfirmText(e.target.value)}
                            placeholder="DELETE"
                          />
                        </div>
                        <div className="scp-row-actions">
                          <button
                            type="submit"
                            className="scp-btn-danger"
                            disabled={
                              loading ||
                              (deleteConfirmText.trim().toUpperCase() !== 'DELETE' &&
                                deleteConfirmText.trim() !== '删除账号')
                            }
                            data-testid="delete-account-confirm-btn"
                          >
                            {loading ? tr('common.deleting', '正在删除…') : tr('safety.deleteConfirmBtn', '确认永久删除账号')}
                          </button>
                          <button
                            type="button"
                            className="scp-btn-ghost"
                            data-testid="delete-account-cancel-btn"
                            onClick={() => setShowDeleteConfirm(false)}
                          >
                            {tr('common.cancel', '取消')}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
