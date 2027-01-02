import { useEffect, useState } from 'react';
import {
  AVATAR_PRESETS,
  type LeaderboardBoard,
  type LeaderboardEntry,
  type LeaderboardScope,
} from '../network/authClient';
import { useAuthStore } from '../store/authStore';
import './account.css';

export interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
  initialBoard?: LeaderboardBoard;
  t?: (key: string, fallback?: string) => string;
}

function formatSummit(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--';
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return m > 0 ? `${m}:${s}` : `${s}s`;
}

export function LeaderboardModal({ open, onClose, initialBoard = 'summit', t }: LeaderboardModalProps) {
  const tr = (key: string, fallback: string) => (t ? t(key, fallback) : fallback);

  const user = useAuthStore((s) => s.user);
  const leaderboard = useAuthStore((s) => s.leaderboard);
  const loading = useAuthStore((s) => s.leaderboardLoading);
  const error = useAuthStore((s) => s.error);
  const fetchLeaderboard = useAuthStore((s) => s.fetchLeaderboard);
  const addFriend = useAuthStore((s) => s.addFriend);
  const blockUser = useAuthStore((s) => s.blockUser);
  const reportUser = useAuthStore((s) => s.reportUser);
  const isBlocked = useAuthStore((s) => s.isBlocked);

  const [board, setBoard] = useState<LeaderboardBoard>(initialBoard);
  const [scope, setScope] = useState<LeaderboardScope>('global');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!open) return;
    setBoard(initialBoard);
    setFeedback('');
  }, [open, initialBoard]);

  useEffect(() => {
    if (!open) return;
    if (scope === 'friends' && !user) return;
    void fetchLeaderboard(board, scope).catch(() => {});
  }, [open, board, scope, user?.id, fetchLeaderboard]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const visibleEntries = (leaderboard?.entries ?? []).filter(
    (entry) => !isBlocked(entry.user_id, entry.nickname)
  );

  async function handleQuickFriend(entry: LeaderboardEntry) {
    if (!user) return;
    try {
      await addFriend(entry.friend_code || entry.nickname);
      setFeedback(`${tr('leaderboard.friendAdded', '已添加好友')}：${entry.nickname}`);
    } catch {
      // store error shows
    }
  }

  async function handleQuickBlock(entry: LeaderboardEntry) {
    if (!user) return;
    try {
      await blockUser({ userId: entry.user_id, nickname: entry.nickname, reason: 'leaderboard_block' });
      setFeedback(`${tr('leaderboard.blocked', '已屏蔽玩家')}：${entry.nickname}`);
    } catch {
      // store error shows
    }
  }

  async function handleQuickReport(entry: LeaderboardEntry) {
    try {
      await reportUser({
        targetUserId: entry.user_id,
        targetNickname: entry.nickname,
        category: 'inappropriate_name',
        details: 'Reported from leaderboard',
      });
      setFeedback(`${tr('leaderboard.reported', '已收到对玩家的举报')}：${entry.nickname}`);
    } catch {
      // store error shows
    }
  }

  function renderMetric(entry: LeaderboardEntry) {
    if (board === 'summit') return <strong>{formatSummit(entry.best_summit_sec)}</strong>;
    if (board === 'endless') return <strong>{entry.score.toFixed(1)} m</strong>;
    return (
      <span>
        <strong>{entry.total_chase_wins} 胜</strong>{' '}
        <small style={{ color: '#c8c4bc' }}>
          ({entry.win_rate}% · {entry.chase_matches} 场)
        </small>
      </span>
    );
  }

  return (
    <div
      className="scp-modal-backdrop"
      data-testid="leaderboard-modal"
      role="dialog"
      aria-modal="true"
      aria-label={tr('leaderboard.title', '云端排行榜')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="scp-modal scp-modal-wide">
        <div className="scp-modal-header">
          <h3 className="scp-modal-title">{tr('leaderboard.title', '云端攀登排行榜')}</h3>
          <button
            type="button"
            className="scp-close-btn"
            data-testid="leaderboard-modal-close"
            onClick={onClose}
          >
            {tr('common.close', '关闭')}
          </button>
        </div>

        <div className="scp-modal-body">
          <div className="scp-lb-controls">
            <div className="scp-tabs" style={{ marginBottom: 0, borderBottom: 0, paddingBottom: 0 }}>
              <button
                type="button"
                className="scp-tab"
                aria-selected={board === 'summit'}
                data-testid="lb-tab-summit"
                onClick={() => setBoard('summit')}
              >
                {tr('leaderboard.summit', '登顶速通')}
              </button>
              <button
                type="button"
                className="scp-tab"
                aria-selected={board === 'endless'}
                data-testid="lb-tab-endless"
                onClick={() => setBoard('endless')}
              >
                {tr('leaderboard.endless', '最高海拔')}
              </button>
              <button
                type="button"
                className="scp-tab"
                aria-selected={board === 'chase'}
                data-testid="lb-tab-chase"
                onClick={() => setBoard('chase')}
              >
                {tr('leaderboard.chase', '追逐胜场')}
              </button>
            </div>

            <div className="scp-row-actions">
              <button
                type="button"
                className={`scp-tab ${scope === 'global' ? 'active' : ''}`}
                aria-selected={scope === 'global'}
                data-testid="lb-scope-global"
                onClick={() => setScope('global')}
              >
                {tr('leaderboard.global', '全球榜')}
              </button>
              <button
                type="button"
                className={`scp-tab ${scope === 'friends' ? 'active' : ''}`}
                aria-selected={scope === 'friends'}
                data-testid="lb-scope-friends"
                onClick={() => setScope('friends')}
              >
                {tr('leaderboard.friends', '好友榜')}
              </button>
              <button
                type="button"
                className="scp-btn-ghost"
                disabled={loading}
                data-testid="lb-refresh-btn"
                onClick={() => void fetchLeaderboard(board, scope).catch(() => {})}
              >
                {loading ? tr('common.loading', '刷新中…') : tr('common.refresh', '刷新')}
              </button>
            </div>
          </div>

          {feedback && (
            <div className="scp-alert scp-alert-success" data-testid="lb-feedback">
              {feedback}
            </div>
          )}

          {error && (
            <div className="scp-alert scp-alert-error" role="alert">
              {error}
            </div>
          )}

          {scope === 'friends' && !user ? (
            <div className="scp-empty-state" data-testid="lb-friends-login-hint">
              {tr('leaderboard.loginForFriends', '请先登录账号或游客试玩以查看好友排行榜。')}
            </div>
          ) : (
            <>
              {user && (
                <div className="scp-lb-myrank" data-testid="lb-my-rank">
                  <span>
                    {tr('leaderboard.myPosition', '我的排名')}：
                    <strong>
                      {leaderboard?.myRank ? `#${leaderboard.myRank}` : tr('leaderboard.unranked', '暂未上榜')}
                    </strong>
                  </span>
                  {leaderboard?.myEntry && renderMetric(leaderboard.myEntry)}
                </div>
              )}

              {loading && visibleEntries.length === 0 ? (
                <div className="scp-empty-state">{tr('common.loading', '正在加载排行榜…')}</div>
              ) : visibleEntries.length === 0 ? (
                <div className="scp-empty-state" data-testid="lb-empty">
                  {tr('leaderboard.empty', '暂无上榜记录，完成一局攀登或追逐即可登榜！')}
                </div>
              ) : (
                <table className="scp-lb-table" data-testid="lb-table">
                  <thead>
                    <tr>
                      <th style={{ width: 56 }}>{tr('leaderboard.rank', '排名')}</th>
                      <th>{tr('leaderboard.player', '行者')}</th>
                      <th>
                        {board === 'summit'
                          ? tr('leaderboard.time', '最快耗时')
                          : board === 'endless'
                            ? tr('leaderboard.altitude', '最高海拔')
                            : tr('leaderboard.wins', '胜场 / 胜率')}
                      </th>
                      <th style={{ textAlign: 'right' }}>{tr('common.actions', '操作')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEntries.map((entry) => {
                      const isMe = user?.id === entry.user_id;
                      const preset =
                        AVATAR_PRESETS.find((p) => p.id === entry.avatar_id) ?? AVATAR_PRESETS[1];
                      return (
                        <tr
                          key={entry.user_id}
                          className={isMe ? 'is-me' : ''}
                          data-testid={`lb-row-${entry.rank}`}
                        >
                          <td className="scp-rank-num">
                            {entry.rank === 1
                              ? '🥇 1'
                              : entry.rank === 2
                                ? '🥈 2'
                                : entry.rank === 3
                                  ? '🥉 3'
                                  : `#${entry.rank}`}
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span
                                className="scp-avatar-badge scp-avatar-badge-sm"
                                style={{ background: entry.cape_color }}
                              >
                                {preset.symbol}
                              </span>
                              <span>
                                <strong>{entry.nickname}</strong>
                                {isMe && (
                                  <span style={{ color: '#ffda93', marginLeft: 5, fontSize: 12 }}>
                                    ({tr('common.you', '你')})
                                  </span>
                                )}
                              </span>
                            </div>
                          </td>
                          <td>{renderMetric(entry)}</td>
                          <td style={{ textAlign: 'right' }}>
                            {!isMe && (
                              <div className="scp-row-actions" style={{ justifyContent: 'flex-end' }}>
                                {user && (
                                  <button
                                    type="button"
                                    className="scp-btn-ghost"
                                    data-testid={`lb-add-friend-${entry.user_id}`}
                                    onClick={() => void handleQuickFriend(entry)}
                                  >
                                    {tr('account.addFriendShort', '+好友')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="scp-btn-ghost"
                                  data-testid={`lb-report-${entry.user_id}`}
                                  onClick={() => void handleQuickReport(entry)}
                                >
                                  {tr('safety.report', '举报')}
                                </button>
                                {user && (
                                  <button
                                    type="button"
                                    className="scp-btn-ghost"
                                    data-testid={`lb-block-${entry.user_id}`}
                                    onClick={() => void handleQuickBlock(entry)}
                                  >
                                    {tr('safety.block', '屏蔽')}
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
