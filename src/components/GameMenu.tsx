import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  buildInviteUrl,
  clearError,
  createRoom,
  gameSeconds,
  getActiveRoomRegion,
  getMenu,
  joinRoom,
  leaveRoom,
  listRooms,
  otherRegion,
  parseRoomInviteFromUrl,
  REGION_HINTS,
  REGION_LABELS,
  sendAction,
  setRegion,
  switchRegionAndRetry,
  watchSession,
} from '../network/syncProtocol';
import type { OnlineSession, PublicRoom, RoomGameMode, ServerRegion } from '../network/syncProtocol';
import { PHYSICS } from '../physics/constants';
import { AI_DIFFICULTY_PROFILES, type AIDifficulty } from '../physics/chaserAI';
import type { ChaseLeadMeters } from '../store/gameStore';
import './menu.css';

export type LocalPlay = 'solo' | 'local' | 'ai' | 'ai_chase';
type Page = 'home' | 'online' | 'create' | 'join' | 'browse' | 'offline' | 'ai_chase' | 'help';

function initialName() {
  try {
    return localStorage.getItem('skychain-name') || '';
  } catch {
    return '';
  }
}
function RoomOptions({
  mode,
  casual,
  listed,
  chaseLeadMeters,
  change,
}: {
  mode: RoomGameMode;
  casual: boolean;
  listed: boolean;
  chaseLeadMeters: ChaseLeadMeters;
  change?: (next: { mode: RoomGameMode; casual: boolean; listed: boolean; chaseLeadMeters: ChaseLeadMeters }) => void;
}) {
  return (
    <div className="rules">
      <div>
        <span>玩法模式</span>
        {change ? (
          <div className="toggle">
            <button
              type="button"
              data-testid="mode-coop"
              aria-pressed={mode === 'coop'}
              onClick={() => change({ mode: 'coop', casual, listed, chaseLeadMeters })}
            >
              经典铁链
            </button>
            <button
              type="button"
              data-testid="mode-chase"
              aria-pressed={mode === 'chase'}
              onClick={() => change({ mode: 'chase', casual, listed, chaseLeadMeters })}
            >
              多人追逐
            </button>
          </div>
        ) : (
          <b>{mode === 'chase' ? '多人追逐（无铁链）' : '经典铁链合作'}</b>
        )}
      </div>

      {mode === 'chase' ? (
        <div>
          <span>逃跑领先</span>
          {change ? (
            <div className="toggle toggle-3">
              {([20, 30, 40] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`room-lead-${m}`}
                  aria-pressed={chaseLeadMeters === m}
                  onClick={() => change({ mode, casual, listed, chaseLeadMeters: m })}
                >
                  {m}m
                </button>
              ))}
            </div>
          ) : (
            <b>领先 {chaseLeadMeters}m · 6秒门禁</b>
          )}
        </div>
      ) : (
        <div>
          <span>复活规则</span>
          {change ? (
            <div className="toggle">
              <button
                type="button"
                aria-pressed={casual}
                onClick={() => change({ mode, casual: true, listed, chaseLeadMeters })}
              >
                存档点
              </button>
              <button
                type="button"
                aria-pressed={!casual}
                onClick={() => change({ mode, casual: false, listed, chaseLeadMeters })}
              >
                硬核
              </button>
            </div>
          ) : (
            <b>{casual ? '存档点' : '硬核'}</b>
          )}
        </div>
      )}

      <div>
        <span>房间权限</span>
        {change ? (
          <div className="toggle">
            <button
              type="button"
              aria-pressed={!listed}
              onClick={() => change({ mode, casual, listed: false, chaseLeadMeters })}
            >
              凭码加入
            </button>
            <button
              type="button"
              aria-pressed={listed}
              onClick={() => change({ mode, casual, listed: true, chaseLeadMeters })}
            >
              公开
            </button>
          </div>
        ) : (
          <b>{listed ? '公开' : '凭码加入'}</b>
        )}
      </div>
      <small>
        {mode === 'chase'
          ? `无铁链猫鼠追逐：1 名逃跑者领先 ${chaseLeadMeters}m 开跑，追捕者享 6 秒起点门禁倒计时，贴近 ≤1.45m 即抓获！`
          : casual
            ? '坠落后全队回到最近的存档点。'
            : '坠落后全队从起点重新攀登。'}
        {listed ? ' 所有人可在列表中找到房间。' : ' 凭房间号或链接加入。'}
      </small>
    </div>
  );
}
function RouteSelector({ region, onChange }: { region: ServerRegion; onChange: (r: ServerRegion) => void }) {
  return (
    <div className="route-bar" data-testid="route-selector">
      <span>联机线路</span>
      <div className="toggle">
        {(['cn', 'cf'] as const).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={region === r}
            data-testid={`route-${r}`}
            onClick={() => onChange(r)}
            title={REGION_HINTS[r]}
          >
            {r === 'cn' ? '国内高速服' : 'CF 全球服'}
          </button>
        ))}
      </div>
      <small>{REGION_HINTS[region]}</small>
    </div>
  );
}

function Lobby({ s, noticeBanner }: { s: OnlineSession; noticeBanner: string }) {
  const host = s.slot === s.hostSlot;
  const me = s.members.find((m) => m.slot === s.slot)!;
  const enough = s.members.length > 1;
  const all = enough && s.members.every((m) => m.ready && m.online);
  const roomRegion = getActiveRoomRegion();
  const [notice, setNotice] = useState('');
  async function invite() {
    try {
      await navigator.clipboard.writeText(buildInviteUrl(s.roomId, roomRegion));
      setNotice('链接已复制');
    } catch {
      setNotice('请分享房间号');
    }
    window.setTimeout(() => setNotice(''), 2500);
  }
  const roomMode: RoomGameMode = s.mode === 'chase' ? 'chase' : 'coop';
  const runnerSlot = s.runnerSlot ?? 0;
  const chaseLeadMeters: ChaseLeadMeters = s.chaseLeadMeters ?? 30;
  return (
    <>
      <div className="menu-row">
        <h2>{roomMode === 'chase' ? '猫鼠追逐大厅' : '组队大厅'}</h2>
        <button className="quiet" onClick={leaveRoom}>
          离开房间
        </button>
      </div>
      <div className="route-badge" data-testid="lobby-region">
        线路：{REGION_LABELS[roomRegion]}（{REGION_HINTS[roomRegion]}）
      </div>
      {noticeBanner && <div className="lobby-notice">{noticeBanner}</div>}
      <div className="room-code">
        <span>
          房间号 <strong data-testid="room-code">{s.roomId.toUpperCase()}</strong>
        </span>
        <button onClick={invite}>{notice || '复制邀请链接'}</button>
      </div>
      <div className="roster">
        {Array.from({ length: 4 }, (_, slot) => {
          const m = s.members.find((t) => t.slot === slot);
          const isRunner = roomMode === 'chase' && slot === runnerSlot;
          return (
            <div key={slot} className={'member ' + (m ? '' : 'empty')}>
              <i>0{slot + 1}</i>
              {m ? (
                <>
                  <b>
                    {m.name}
                    {slot === s.slot ? '（你）' : ''}
                  </b>
                  {roomMode === 'chase' && (
                    <span className={`role-pill ${isRunner ? 'role-runner' : 'role-chaser'}`}>
                      {isRunner ? '逃跑者' : '追捕者'}
                    </span>
                  )}
                  <small className={m.online && m.ready ? 'ready' : ''}>
                    {!m.online ? '断线保留中' : slot === s.hostSlot ? '房主' : m.ready ? '已准备' : '未准备'}
                  </small>
                  {host && roomMode === 'chase' && !isRunner && (
                    <button
                      type="button"
                      className="role-switch-btn"
                      data-testid={`assign-runner-${slot}`}
                      onClick={() => sendAction({ type: 'assignRole', slot })}
                    >
                      设为逃跑
                    </button>
                  )}
                  {host && slot !== s.slot && (
                    <button
                      title={'移出 ' + m.name}
                      className="kick"
                      onClick={() => {
                        if (confirm('将 ' + m.name + ' 移出房间？')) sendAction({ type: 'kick', slot });
                      }}
                    >
                      移出
                    </button>
                  )}
                </>
              ) : (
                <span>空位</span>
              )}
            </div>
          );
        })}
      </div>
      <RoomOptions
        mode={roomMode}
        casual={s.casual}
        listed={s.public}
        chaseLeadMeters={chaseLeadMeters}
        change={
          host
            ? (next) =>
                sendAction({
                  type: 'settings',
                  mode: next.mode,
                  casual: next.casual,
                  public: next.listed,
                  chaseLeadMeters: next.chaseLeadMeters,
                })
            : undefined
        }
      />
      <small className="hint">
        {!enough
          ? '至少两位玩家才能出发，开局后将锁定队伍。'
          : all
            ? '全员就绪，等待房主开始。'
            : '等待队员准备，更改玩法或规则后需重新准备。'}
      </small>
      {host ? (
        <button className="primary" data-testid="lobby-start-btn" disabled={!all} onClick={() => sendAction({ type: 'start' })}>
          {roomMode === 'chase' ? '开始猫鼠追逐' : '开始游戏'}
        </button>
      ) : (
        <button className="primary" data-testid="lobby-ready-btn" onClick={() => sendAction({ type: 'ready', ready: !me.ready })}>
          {me.ready ? '取消准备' : '准备'}
        </button>
      )}
    </>
  );
}
function Directory({ join, region }: { join: (code: string) => void; region: ServerRegion }) {
  const [rooms, setRooms] = useState<PublicRoom[]>([]);
  const [message, setMessage] = useState('正在寻找队伍…');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setMessage(`正在查询${REGION_LABELS[region]}公开房间…`);
    const refresh = () =>
      listRooms(region)
        .then((list) => {
          if (!active) return;
          setRooms(list);
          setMessage(list.length ? '' : `暂无等待中的公开房间（${REGION_LABELS[region]}）`);
        })
        .catch((err: unknown) => {
          if (active) {
            setRooms([]);
            setMessage(err instanceof Error ? err.message : '无法连接大厅，请稍后刷新。');
          }
        });
    void refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [version, region]);
  return (
    <>
      <div className="menu-row">
        <h2>公开房间</h2>
        <button className="quiet" onClick={() => setVersion((v) => v + 1)}>
          刷新
        </button>
      </div>
      {message && <p>{message}</p>}
      <div className="room-list">
        {rooms.map((r) => (
          <button key={r.roomId} onClick={() => join(r.roomId)}>
            <b>{r.hostName}</b>
            <span>
              {r.mode === 'chase' ? '猫鼠追逐' : r.casual ? '存档点' : '硬核'} · {r.count}/4
            </span>
            <strong>加入 ›</strong>
          </button>
        ))}
      </div>
    </>
  );
}

export function GameMenu({
  start,
}: {
  start: (mode: LocalPlay, chaseOpts?: { leadMeters: ChaseLeadMeters; difficulty: AIDifficulty }) => void;
}) {
  const { session: s, status, statusDetail, error, errorCanSwitch, region, lobbyNotice } =
    useSyncExternalStore(watchSession, getMenu);
  const invitation = parseRoomInviteFromUrl();
  const [page, setPage] = useState<Page>(invitation.roomId ? 'join' : 'home');
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(invitation.roomId?.toUpperCase() || '');
  const [roomMode, setRoomMode] = useState<RoomGameMode>('coop');
  const [casual, setCasual] = useState(true);
  const [listed, setListed] = useState(false);
  const [roomChaseLead, setRoomChaseLead] = useState<ChaseLeadMeters>(30);
  const [aiLead, setAiLead] = useState<ChaseLeadMeters>(30);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('pressure');
  const [inviteRegion, setInviteRegion] = useState<ServerRegion | null>(invitation.region);
  const lastRoom = useRef(false);
  const go = (p: Page) => {
    setPage(p);
    clearError();
  };
  useEffect(() => {
    if (s) lastRoom.current = true;
    else if (lastRoom.current) {
      lastRoom.current = false;
      setPage('online');
    }
  }, [s]);
  const busy = status === 'joining' || status === 'reconnecting';
  const home = page === 'home' && !s;
  const back = () => {
    if (s || busy) leaveRoom();
    else if (['create', 'join', 'browse'].includes(page)) {
      history.replaceState(null, '', '/');
      go('online');
    } else go('home');
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !home && !s) back();
      if (e.target instanceof HTMLInputElement || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const items = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.start-menu button:not(:disabled)'),
      );
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });
  const option = (label: string, action: () => void, note?: string) => (
    <button className="choice" onClick={action}>
      <span>{label}</span>
      {note && <small>{note}</small>}
      <i>›</i>
    </button>
  );
  const join = (id: string, explicit?: ServerRegion) => joinRoom(name.trim(), id, explicit);
  const nickname = (
    <label className="entry">
      昵称
      <input
        value={name}
        maxLength={16}
        placeholder="留空使用默认昵称"
        onChange={(e) => {
          setName(e.target.value);
          try {
            localStorage.setItem('skychain-name', e.target.value);
          } catch {
            /* optional */
          }
        }}
      />
    </label>
  );
  return (
    <main className={'start-menu ' + (home ? 'main-title' : 'submenu')}>
      <section className="menu-panel">
        {!s && !home && !busy && (
          <button className="back" onClick={back}>
            ‹　返回
          </button>
        )}
        {busy ? (
          <>
            <h2>{status === 'reconnecting' ? '正在重连' : '正在连接'}</h2>
            {statusDetail && <p className="status-detail">{statusDetail}</p>}
            <button className="quiet" onClick={back}>
              取消
            </button>
          </>
        ) : s ? (
          <Lobby s={s} noticeBanner={lobbyNotice} />
        ) : home ? (
          <>
            <h1>云链浮迹</h1>
            <div className="menu-subtitle">SKY CHAIN PARKOUR · v13</div>
            {option('多人游戏', () => go('online'), '铁链合作 / 猫鼠追逐')}
            <button className="choice" data-testid="menu-ai-chase" onClick={() => go('ai_chase')}>
              <span>AI 追逐模式</span>
              <small>单人游龙逃生 · 真实寻路</small>
              <i>›</i>
            </button>
            {option('单人游戏', () => go('offline'), '独行 / AI 陪练')}
            {option('本地双人', () => start('local'), '共用键盘')}
            {option('操作指南', () => go('help'))}
          </>
        ) : page === 'offline' ? (
          <>
            <h2>单人游戏</h2>
            {option('AI 追逐模式', () => go('ai_chase'), '真实跳台寻路追捕')}
            {option('独自攀登', () => start('solo'), '无锁链 · 多路径自由爬升')}
            {option('AI 陪练', () => start('ai'), '双人串链合作')}
          </>
        ) : page === 'ai_chase' ? (
          <>
            <h2>AI 追逐模式</h2>
            <p>
              在三线并行的游龙空岛网中甩开 AI 追捕者，率先登上 {PHYSICS.SUMMIT_ALTITUDE}m 苍穹神殿即逃脱胜利！
              AI 沿真实平台跑酷跳台追击，距离小于 1.35m 即被抓获。
            </p>
            <div className="rules">
              <div>
                <span>起跑领先</span>
                <div className="toggle toggle-3">
                  {([20, 30, 40] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-testid={`ai-lead-${m}`}
                      aria-pressed={aiLead === m}
                      onClick={() => setAiLead(m)}
                    >
                      领先 {m}m
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span>AI 强度</span>
                <div className="toggle toggle-3">
                  {(['standard', 'pressure', 'hunter'] as const).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      data-testid={`ai-diff-${diff}`}
                      aria-pressed={aiDifficulty === diff}
                      onClick={() => setAiDifficulty(diff)}
                    >
                      {AI_DIFFICULTY_PROFILES[diff].label}
                    </button>
                  ))}
                </div>
              </div>
              <small>{AI_DIFFICULTY_PROFILES[aiDifficulty].subtitle} · 开局 3 秒倒计时后同步出发。</small>
            </div>
            <button
              className="primary"
              data-testid="start-ai-chase"
              onClick={() => start('ai_chase', { leadMeters: aiLead, difficulty: aiDifficulty })}
            >
              开始追逐逃生
            </button>
          </>
        ) : page === 'online' ? (
          <>
            <h2>多人游戏</h2>
            {nickname}
            <RouteSelector region={region} onChange={setRegion} />
            {option('创建房间', () => go('create'))}
            {option('输入房间号', () => go('join'))}
            {option('浏览公开房间', () => go('browse'))}
          </>
        ) : page === 'create' ? (
          <>
            <h2>创建房间</h2>
            <p>
              {roomMode === 'chase'
                ? `猫鼠追逐（无铁链）· 2–4 人 · 1 名逃跑者 vs 1–3 名追捕者`
                : `经典铁链合作 · 2–4 人 · 全员登上 ${PHYSICS.SUMMIT_ALTITUDE} 米神殿`}
            </p>
            <RouteSelector region={region} onChange={setRegion} />
            <RoomOptions
              mode={roomMode}
              casual={casual}
              listed={listed}
              chaseLeadMeters={roomChaseLead}
              change={(next) => {
                setRoomMode(next.mode);
                setCasual(next.casual);
                setListed(next.listed);
                setRoomChaseLead(next.chaseLeadMeters);
              }}
            />
            <button
              className="primary"
              data-testid="create-room-submit"
              onClick={() => createRoom(name.trim(), listed, casual, region, roomMode, roomChaseLead)}
            >
              {roomMode === 'chase' ? '创建猫鼠追逐大厅' : '创建大厅'}
            </button>
          </>
        ) : page === 'join' ? (
          <>
            <h2>加入房间</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (/^[A-Z0-9]{6}$/.test(code)) join(code, inviteRegion ?? undefined);
              }}
            >
              {nickname}
              <RouteSelector
                region={region}
                onChange={(r) => {
                  setInviteRegion(r);
                  setRegion(r);
                }}
              />
              <label className="entry">
                房间号
                <input
                  autoComplete="off"
                  autoCapitalize="characters"
                  placeholder="6 位字母或数字（可粘贴邀请链接）"
                  value={code}
                  onChange={(e) => {
                    const input = e.target.value.trim();
                    if (input.includes('?')) {
                      const parsed = parseRoomInviteFromUrl(input.slice(input.indexOf('?')));
                      if (parsed.region) {
                        setInviteRegion(parsed.region);
                        setRegion(parsed.region);
                      }
                      setCode((parsed.roomId || '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6));
                    } else {
                      setInviteRegion(null);
                      setCode(input.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6));
                    }
                  }}
                />
              </label>
              <button className="primary" disabled={!/^[A-Z0-9]{6}$/.test(code)}>
                加入房间
              </button>
            </form>
          </>
        ) : page === 'browse' ? (
          <>
            <RouteSelector region={region} onChange={setRegion} />
            <Directory join={(id) => join(id, region)} region={region} />
            <button
              className="primary"
              onClick={() => {
                setListed(true);
                go('create');
              }}
            >
              创建公开房间
            </button>
          </>
        ) : (
          <>
            <h2>操作指南</h2>
            <p>点击画面控制视角，滚轮调节距离。按 Esc 打开设置。</p>
            <dl>
              {[
                ['移动 / 跳跃', 'W A S D　/　空格（空中支持大幅转向）'],
                ['攀上边缘 / 松手', 'W　/　S'],
                ['站稳后拉起队友', 'F 或鼠标右键'],
                ['返回存档点', 'R'],
                ['本地二号玩家', '方向键　/　回车'],
                ['二号玩家拉人', '右 Ctrl'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p>在线时按 R 提议全队复位，按 N 取消。所有人站上终点平台后通关。进局后退出会让队伍返回大厅。</p>
          </>
        )}
        {error && (
          <div className="error-box" role="alert">
            <div>{error}</div>
            {errorCanSwitch && !s && (
              <button type="button" className="retry-switch" onClick={switchRegionAndRetry}>
                切换至{REGION_LABELS[otherRegion(region)]}并重试
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  );
}

function ResetVote({ s }: { s: OnlineSession }) {
  const vote = s.resetVote!;
  const [time, setTime] = useState(gameSeconds);
  useEffect(() => {
    const timer = window.setInterval(() => setTime(gameSeconds()), 200);
    const key = (e: KeyboardEvent) => {
      if (e.code === 'KeyN' && !e.repeat) sendAction({ type: 'rejectReset' });
    };
    window.addEventListener('keydown', key);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', key);
    };
  }, []);
  const already = vote.slots.includes(s.slot);
  return (
    <div className="reset-vote">
      <span>
        {s.members.find((m) => m.slot === vote.slots[0])?.name} 提议全队复位　{vote.slots.length}/
        {s.members.length} 同意 · {Math.max(0, Math.ceil(vote.untilMs / 1000 - time))} 秒
      </span>
      <button disabled={already} onClick={() => sendAction({ type: 'reset' })}>
        {already ? '已同意' : 'R 同意'}
      </button>
      <button onClick={() => sendAction({ type: 'rejectReset' })}>N 取消</button>
    </div>
  );
}

export function MatchOverlay() {
  const { session: s, status, error } = useSyncExternalStore(watchSession, getMenu);
  const done = s?.phase === 'finished';
  const lost = s?.members.filter((m) => !m.online) ?? [];
  const waiting = s?.members.filter((m) => !m.loaded) ?? [];
  const show =
    !!s &&
    (done || status === 'reconnecting' || lost.length > 0 || waiting.length > 0 || s.phase === 'loading');
  useEffect(() => {
    if (show && document.pointerLockElement) document.exitPointerLock();
  }, [show]);
  if (!s) return null;
  if (!show)
    return (
      <>
        {s.resetVote && <ResetVote s={s} />}
        {error && (
          <button className="match-error" onClick={clearError}>
            {error} ×
          </button>
        )}
      </>
    );
  const host = s.slot === s.hostSlot;
  const isOnlineChase = s.mode === 'chase';
  const cr = s.chaseResult;
  const catcherName =
    cr?.catcherSlot !== undefined ? s.members.find((m) => m.slot === cr.catcherSlot)?.name ?? `#${cr.catcherSlot + 1}` : '';
  const runnerName =
    cr ? s.members.find((m) => m.slot === cr.runnerSlot)?.name ?? `#${cr.runnerSlot + 1}` : '';
  return (
    <div className="start-menu match-overlay" data-testid="match-overlay">
      <section className="menu-panel">
        <h2>
          {done
            ? isOnlineChase && cr
              ? cr.winner === 'chasers'
                ? '抓获！追捕者胜利'
                : cr.reason === 'summit'
                  ? '逃脱成功！登顶神殿'
                  : '逃脱成功！撑满倒计时'
              : '全队登顶'
            : status === 'reconnecting'
              ? '正在重连'
              : lost.length
                ? '等待队友重连'
                : '正在集结'}
        </h2>
        {done ? (
          isOnlineChase && cr ? (
            <p data-testid="chase-result-summary">
              {cr.winner === 'chasers'
                ? `${catcherName} 成功抓获逃跑者 ${runnerName}！`
                : `逃跑者 ${runnerName} 甩开追捕赢得胜利！`}{' '}
              用时 {Math.floor(cr.elapsedMs / 60000)} 分 {Math.floor(cr.elapsedMs / 1000) % 60} 秒 · 逃跑海拔{' '}
              {cr.runnerAltitude.toFixed(1)}m
            </p>
          ) : (
            <p>
              {s.members.length} 人抵达苍穹金色神殿 · 用时 {Math.floor(s.elapsedMs / 60000)} 分{' '}
              {Math.floor(s.elapsedMs / 1000) % 60} 秒
            </p>
          )
        ) : lost.length || status === 'reconnecting' ? (
          <p>已暂停攀登，断线席位保留 30 秒。</p>
        ) : (
          <p>所有人加载完成后同时出发。</p>
        )}
        {s.members.map((m) => (
          <div key={m.slot} className="member">
            <i>0{m.slot + 1}</i>
            <b>{m.name}</b>
            {isOnlineChase && (
              <span className={`role-pill ${m.slot === (s.runnerSlot ?? 0) ? 'role-runner' : 'role-chaser'}`}>
                {m.slot === (s.runnerSlot ?? 0) ? '逃跑者' : '追捕者'}
              </span>
            )}
            <small>
              {done
                ? isOnlineChase
                  ? m.slot === (s.runnerSlot ?? 0)
                    ? cr?.winner === 'runner'
                      ? '逃脱胜'
                      : '被抓获'
                    : cr?.winner === 'chasers'
                      ? '追捕胜'
                      : '未抓获'
                  : '登顶'
                : !m.online
                  ? '断线'
                  : m.loaded
                    ? '已就绪'
                    : '加载中'}
            </small>
          </div>
        ))}
        {host && done && isOnlineChase && (
          <button
            className="primary"
            data-testid="chase-swap-rematch"
            disabled={status !== 'connected'}
            onClick={() => sendAction({ type: 'swapAndRematch' })}
          >
            交换角色再来一局
          </button>
        )}
        {host && (
          <button
            className={done && isOnlineChase ? 'quiet' : 'primary'}
            disabled={status !== 'connected'}
            onClick={() => sendAction({ type: 'lobby' })}
          >
            返回大厅
          </button>
        )}
        {!host && done && <p>{isOnlineChase ? '等待房主交换角色重开或返回大厅' : '等待房主带队返回大厅'}</p>}
        <button
          className="quiet"
          onClick={() => {
            if (done || confirm('退出后全队将返回大厅，确定退出？')) leaveRoom();
          }}
        >
          退出房间
        </button>
      </section>
    </div>
  );
}
