import { useCallback, useEffect, useState } from 'react';
import {
  fetchPublicRoomsHttp,
  joinRoom,
  quickMatch,
  REGION_LABELS,
  type PublicRoom,
  type RoomGameMode,
  type ServerRegion,
} from '../network/syncProtocol';
import { useAuthStore } from '../store/authStore';
import './account.css';

export interface PublicLobbyBrowserProps {
  playerName: string;
  region: ServerRegion;
  onRegionChange?: (region: ServerRegion) => void;
  onBack?: () => void;
  onJoined?: () => void;
  t?: (key: string, fallback?: string) => string;
}

export function PublicLobbyBrowser({
  playerName,
  region,
  onRegionChange,
  onBack,
  onJoined,
  t,
}: PublicLobbyBrowserProps) {
  const tr = (key: string, fallback: string) => (t ? t(key, fallback) : fallback);

  const user = useAuthStore((s) => s.user);
  const isBlocked = useAuthStore((s) => s.isBlocked);
  const blockUser = useAuthStore((s) => s.blockUser);
  const reportUser = useAuthStore((s) => s.reportUser);

  const [modeFilter, setModeFilter] = useState<RoomGameMode | 'any'>('any');
  const [rooms, setRooms] = useState<PublicRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [passwordTarget, setPasswordTarget] = useState<PublicRoom | null>(null);
  const [passwordInput, setPasswordInput] = useState('');

  const effectiveName = (playerName || user?.nickname || '').trim();

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await fetchPublicRoomsHttp(region, modeFilter);
      setRooms(list);
    } catch (err) {
      setRooms([]);
      setError(err instanceof Error ? err.message : tr('lobby.loadFailed', '无法获取公开房间列表'));
    } finally {
      setLoading(false);
    }
  }, [region, modeFilter]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const visibleRooms = rooms.filter((r) => !isBlocked(null, r.hostName));
  const hiddenByBlock = rooms.length - visibleRooms.length;

  function handleQuickMatch() {
    setError('');
    setNotice('');
    quickMatch(effectiveName, modeFilter, { region });
    onJoined?.();
  }

  function handleSelectRoom(room: PublicRoom) {
    setError('');
    setNotice('');
    if (room.hasPassword) {
      setPasswordTarget(room);
      setPasswordInput('');
      return;
    }
    joinRoom(effectiveName, room.roomId, room.region || region);
    onJoined?.();
  }

  function handleSubmitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordTarget || !passwordInput.trim()) return;
    joinRoom(effectiveName, passwordTarget.roomId, passwordTarget.region || region, passwordInput.trim());
    setPasswordTarget(null);
    setPasswordInput('');
    onJoined?.();
  }

  async function handleReportRoom(room: PublicRoom) {
    try {
      await reportUser({
        targetNickname: room.hostName,
        roomId: room.roomId,
        category: 'inappropriate_name',
        details: `Reported public room "${room.roomName}"`,
      });
      setNotice(`${tr('safety.reportedRoom', '已提交举报')}：${room.roomName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('safety.reportFailed', '举报提交失败'));
    }
  }

  async function handleBlockHost(room: PublicRoom) {
    if (!user) {
      setNotice(tr('safety.loginToBlock', '登录后即可将房主加入云端屏蔽名单'));
      return;
    }
    try {
      await blockUser({ nickname: room.hostName, reason: 'public_lobby_block' });
      setNotice(`${tr('safety.blockedHost', '已屏蔽房主')}：${room.hostName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr('safety.blockFailed', '屏蔽失败'));
    }
  }

  return (
    <div className="scp-lobby-browser" data-testid="public-lobby-browser">
      <div className="scp-lobby-toolbar">
        {onBack && (
          <button type="button" className="scp-btn-ghost" data-testid="lobby-back-btn" onClick={onBack}>
            ← {tr('common.back', '返回')}
          </button>
        )}
        <div className="scp-row-actions">
          {onRegionChange && (
            <>
              <button
                type="button"
                className={`scp-tab ${region === 'cn' ? 'active' : ''}`}
                data-testid="lobby-region-cn"
                onClick={() => onRegionChange('cn')}
              >
                {REGION_LABELS.cn}
              </button>
              <button
                type="button"
                className={`scp-tab ${region === 'cf' ? 'active' : ''}`}
                data-testid="lobby-region-cf"
                onClick={() => onRegionChange('cf')}
              >
                {REGION_LABELS.cf}
              </button>
            </>
          )}
          <button
            type="button"
            className="scp-btn-ghost"
            disabled={loading}
            data-testid="lobby-refresh-btn"
            onClick={() => void refresh()}
          >
            {loading ? tr('common.loading', '刷新中…') : tr('common.refresh', '刷新列表')}
          </button>
        </div>
      </div>

      <button
        type="button"
        className="scp-btn-primary"
        data-testid="quick-match-btn"
        onClick={handleQuickMatch}
      >
        ⚡ {tr('lobby.quickMatch', '一键快速匹配')} (
        {modeFilter === 'any'
          ? tr('lobby.modeAny', '全部模式')
          : modeFilter === 'chase'
            ? tr('lobby.modeChase', '多人追逐')
            : tr('lobby.modeCoop', '经典铁链')}
        )
      </button>

      <div className="scp-lobby-filters" role="tablist">
        <button
          type="button"
          className="scp-tab"
          aria-selected={modeFilter === 'any'}
          data-testid="lobby-filter-all"
          onClick={() => setModeFilter('any')}
        >
          {tr('lobby.filterAll', '全部房间')}
        </button>
        <button
          type="button"
          className="scp-tab"
          aria-selected={modeFilter === 'coop'}
          data-testid="lobby-filter-coop"
          onClick={() => setModeFilter('coop')}
        >
          {tr('lobby.modeCoop', '经典铁链')}
        </button>
        <button
          type="button"
          className="scp-tab"
          aria-selected={modeFilter === 'chase'}
          data-testid="lobby-filter-chase"
          onClick={() => setModeFilter('chase')}
        >
          {tr('lobby.modeChase', '多人追逐')}
        </button>
      </div>

      {notice && (
        <div className="scp-alert scp-alert-success" data-testid="lobby-notice">
          {notice}
        </div>
      )}
      {error && (
        <div className="scp-alert scp-alert-error" role="alert" data-testid="lobby-error">
          {error}
        </div>
      )}

      {passwordTarget && (
        <form
          className="scp-password-prompt"
          data-testid="room-password-dialog"
          onSubmit={handleSubmitPassword}
        >
          <div style={{ fontSize: 13.5, color: '#ffda93', fontWeight: 700 }}>
            🔒 {tr('lobby.enterPasswordFor', '输入房间密码')}：{passwordTarget.roomName} (
            {passwordTarget.roomId.toUpperCase()})
          </div>
          <div className="scp-row-actions">
            <input
              type="password"
              required
              autoFocus
              className="scp-input"
              style={{ flex: 1, minWidth: 140 }}
              data-testid="room-password-input"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder={tr('lobby.passwordPlaceholder', '请输入房间密码')}
            />
            <button
              type="submit"
              className="scp-btn-primary"
              data-testid="room-password-submit"
            >
              {tr('lobby.join', '加入')}
            </button>
            <button
              type="button"
              className="scp-btn-ghost"
              data-testid="room-password-cancel"
              onClick={() => setPasswordTarget(null)}
            >
              {tr('common.cancel', '取消')}
            </button>
          </div>
        </form>
      )}

      <div className="scp-room-list" data-testid="public-room-list">
        {loading && visibleRooms.length === 0 ? (
          <div className="scp-empty-state">{tr('lobby.searching', '正在搜索公开房间…')}</div>
        ) : visibleRooms.length === 0 ? (
          <div className="scp-empty-state" data-testid="public-room-empty">
            {tr('lobby.noRooms', '当前没有等待中的公开房间，点击上方「一键快速匹配」立即开房！')}
          </div>
        ) : (
          visibleRooms.map((room) => (
            <div
              key={room.roomId}
              className="scp-room-card"
              data-testid={`public-room-row-${room.roomId}`}
            >
              <div className="scp-room-info">
                <div className="scp-room-title">
                  {room.hasPassword && (
                    <span
                      title={tr('lobby.passwordProtected', '密码保护')}
                      data-testid={`room-lock-${room.roomId}`}
                    >
                      🔒
                    </span>
                  )}
                  <span>{room.roomName}</span>
                </div>
                <div className="scp-room-meta">
                  <span
                    className={`scp-pill ${room.mode === 'chase' ? 'scp-pill-crimson' : 'scp-pill-emerald'}`}
                  >
                    {room.mode === 'chase'
                      ? `${tr('lobby.modeChase', '多人追逐')} · ${room.chaseLeadMeters}m`
                      : `${tr('lobby.modeCoop', '经典铁链')} · ${room.casual ? tr('lobby.casual', '存档点') : tr('lobby.hardcore', '硬核')}`}
                  </span>
                  <span className="scp-pill scp-pill-slate">{room.region.toUpperCase()}</span>
                  <span>
                    {tr('lobby.host', '房主')}：{room.hostName}
                  </span>
                  <span>#{room.roomId.toUpperCase()}</span>
                </div>
              </div>
              <div className="scp-room-right">
                <span className="scp-room-seats">
                  {room.count}/{room.maxPlayers}
                </span>
                <button
                  type="button"
                  className="scp-btn-secondary"
                  data-testid={`join-room-btn-${room.roomId}`}
                  onClick={() => handleSelectRoom(room)}
                >
                  {room.hasPassword ? tr('lobby.unlockJoin', '凭密加入') : tr('lobby.join', '加入')}
                </button>
                <button
                  type="button"
                  className="scp-btn-ghost"
                  title={tr('safety.report', '举报')}
                  data-testid={`report-room-btn-${room.roomId}`}
                  onClick={() => void handleReportRoom(room)}
                >
                  {tr('safety.report', '举报')}
                </button>
                {user && (
                  <button
                    type="button"
                    className="scp-btn-ghost"
                    title={tr('safety.block', '屏蔽房主')}
                    data-testid={`block-room-host-btn-${room.roomId}`}
                    onClick={() => void handleBlockHost(room)}
                  >
                    {tr('safety.block', '屏蔽')}
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {hiddenByBlock > 0 && (
        <div style={{ fontSize: 12, color: '#c8c4bc' }}>
          {tr('lobby.hiddenBlocked', '已根据你的屏蔽名单隐藏房间数')}：{hiddenByBlock}
        </div>
      )}
    </div>
  );
}
