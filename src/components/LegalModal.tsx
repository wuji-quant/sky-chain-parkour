import { useEffect, useState, type CSSProperties } from 'react';
import { getLocale } from '../i18n';
import './account.css';

export type LegalSection = 'privacy' | 'terms' | 'account-deletion';

export interface LegalModalProps {
  section: LegalSection | null;
  onClose: () => void;
  locale?: string;
}

type ModalLang = 'zh' | 'en';

function resolveModalLang(locale?: string): ModalLang {
  const source = (locale || getLocale() || 'en').toLowerCase();
  return source.startsWith('zh') ? 'zh' : 'en';
}

const SECTION_STYLE: CSSProperties = {
  color: '#ece7dc',
  fontSize: '13.5px',
  lineHeight: 1.72,
};

const H3_STYLE: CSSProperties = {
  margin: '18px 0 8px',
  fontSize: '15px',
  fontWeight: 700,
  color: '#ffda93',
  paddingLeft: '10px',
  borderLeft: '3px solid #ffda93',
};

const P_STYLE: CSSProperties = {
  margin: '8px 0',
};

const UL_STYLE: CSSProperties = {
  margin: '8px 0 12px',
  paddingLeft: '20px',
};

const LI_STYLE: CSSProperties = {
  margin: '5px 0',
};

const CALLOUT_STYLE: CSSProperties = {
  margin: '14px 0',
  padding: '12px 14px',
  borderRadius: '10px',
  background: 'rgba(255, 218, 147, 0.08)',
  border: '1px solid rgba(255, 218, 147, 0.28)',
};

const CODE_STYLE: CSSProperties = {
  padding: '1px 6px',
  borderRadius: '5px',
  background: 'rgba(255, 255, 255, 0.09)',
  color: '#ffda93',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  fontSize: '12.5px',
  userSelect: 'text',
};

const META_STYLE: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px 16px',
  fontSize: '12px',
  color: '#c8c4bc',
  marginBottom: '12px',
  paddingBottom: '10px',
  borderBottom: '1px solid rgba(255, 218, 147, 0.14)',
};

/**
 * Self-contained in-game Legal / Compliance modal (Privacy Policy, Terms of Service,
 * Account Deletion). Contains ZERO external links so sandboxed portals (CrazyGames,
 * TapTap H5, Discord Activities) never navigate away from the game frame.
 */
export function LegalModal({ section, onClose, locale }: LegalModalProps) {
  const [activeSection, setActiveSection] = useState<LegalSection>(section ?? 'privacy');
  const [lang, setLang] = useState<ModalLang>(() => resolveModalLang(locale));

  useEffect(() => {
    if (section) {
      setActiveSection(section);
    }
  }, [section]);

  useEffect(() => {
    setLang(resolveModalLang(locale));
  }, [locale, section]);

  useEffect(() => {
    if (!section) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [section, onClose]);

  if (!section) return null;

  const isZh = lang === 'zh';

  const headerTitle =
    activeSection === 'privacy'
      ? isZh
        ? '隐私政策'
        : 'Privacy Policy'
      : activeSection === 'terms'
        ? isZh
          ? '用户服务条款'
          : 'Terms of Service'
        : isZh
          ? '账号与数据删除指南'
          : 'Account & Data Deletion';

  return (
    <div
      className="scp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
      data-testid="legal-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="scp-modal scp-modal-wide">
        <div className="scp-modal-header">
          <h2 className="scp-modal-title">{headerTitle}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="scp-close-btn"
              data-testid="legal-lang-toggle"
              onClick={() => setLang(isZh ? 'en' : 'zh')}
            >
              {isZh ? 'English' : '简体中文'}
            </button>
            <button
              type="button"
              className="scp-close-btn"
              data-testid="legal-modal-close"
              onClick={onClose}
            >
              {isZh ? '关闭' : 'Close'}
            </button>
          </div>
        </div>

        <div className="scp-modal-body">
          <div className="scp-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'privacy'}
              className={`scp-tab ${activeSection === 'privacy' ? 'active' : ''}`}
              data-testid="legal-tab-privacy"
              onClick={() => setActiveSection('privacy')}
            >
              {isZh ? '隐私政策' : 'Privacy Policy'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'terms'}
              className={`scp-tab ${activeSection === 'terms' ? 'active' : ''}`}
              data-testid="legal-tab-terms"
              onClick={() => setActiveSection('terms')}
            >
              {isZh ? '服务条款' : 'Terms of Service'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === 'account-deletion'}
              className={`scp-tab ${activeSection === 'account-deletion' ? 'active' : ''}`}
              data-testid="legal-tab-account-deletion"
              onClick={() => setActiveSection('account-deletion')}
            >
              {isZh ? '账号注销' : 'Account Deletion'}
            </button>
          </div>

          <div style={META_STYLE}>
            <span>
              <strong>{isZh ? '应用：' : 'App:'}</strong> Sky Chain Parkour · 云链浮迹
            </span>
            <span>
              <strong>{isZh ? '运营方：' : 'Operator:'}</strong> wzdong
            </span>
            <span>
              <strong>{isZh ? '联系邮箱：' : 'Support:'}</strong>{' '}
              <code style={CODE_STYLE}>support@wzdong.xyz</code>
            </span>
          </div>

          {activeSection === 'privacy' && (
            <div style={SECTION_STYLE} data-testid="legal-content-privacy">
              {isZh ? (
                <>
                  <p style={P_STYLE}>
                    本隐私政策说明<strong>《云链浮迹》（Sky Chain Parkour）</strong>如何遵循最小必要原则，收集、使用、存储与保护您的游戏信息。离线单人攀登与 AI 追逐模式无需注册登录，不收集任何个人身份信息。
                  </p>
                  <h3 style={H3_STYLE}>1. 我们收集的信息类型</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>
                      <strong>账号与资料（可选）：</strong>正式注册邮箱、加盐哈希密码（PBKDF2-SHA256）、玩家昵称、预设头像 ID、披风配色及好友码。
                    </li>
                    <li style={LI_STYLE}>
                      <strong>成绩与排行榜：</strong>最高海拔、679m 登顶最快耗时、无尽海拔记录、追逐胜场统计及成就解锁记录。
                    </li>
                    <li style={LI_STYLE}>
                      <strong>联机同步与安全：</strong>房间同步状态、用于路由与防滥用的临时网络信息、玩家主动提交的举报与拉黑列表。
                    </li>
                    <li style={LI_STYLE}>
                      <strong>本地偏好：</strong>画质档位、音量、语言等设置仅保存于设备本地存储（localStorage）。
                    </li>
                  </ul>
                  <h3 style={H3_STYLE}>2. 数据使用与保护</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>所有联机与云端通信全程采用 HTTPS / WSS 加密传输，绝不明文保存密码。</li>
                    <li style={LI_STYLE}>绝不向第三方出售或出租您的个人数据；在支持激励广告的合规 H5 平台，仅调用平台官方宿主容器广告能力，不接入未知第三方追踪 SDK。</li>
                  </ul>
                  <h3 style={H3_STYLE}>3. 您的权利与未成年人保护</h3>
                  <p style={P_STYLE}>
                    您可随时在游戏内查看、修改资料或永久注销账号（注销后云端留存 0 条个人记录）。未成年人请在监护人指导下合理安排游玩时间。如有隐私疑问请联系 <code style={CODE_STYLE}>support@wzdong.xyz</code>。
                  </p>
                </>
              ) : (
                <>
                  <p style={P_STYLE}>
                    This Privacy Policy explains how <strong>Sky Chain Parkour</strong> collects, uses, stores, and protects the minimum data needed for cloud accounts, multiplayer rooms, leaderboards, and community safety. Offline Solo and AI Chase modes require no account and collect no personal identifying information.
                  </p>
                  <h3 style={H3_STYLE}>1. Information We Collect</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>
                      <strong>Account &amp; Profile (Optional):</strong> Registered email address, salted PBKDF2-SHA256 password hash, nickname, preset avatar ID, cape color, and friend code.
                    </li>
                    <li style={LI_STYLE}>
                      <strong>Gameplay &amp; Leaderboards:</strong> Best altitude, fastest 679m summit time, endless altitude record, chase match stats, and unlocked achievements.
                    </li>
                    <li style={LI_STYLE}>
                      <strong>Multiplayer &amp; Safety:</strong> Transient WebSocket room state, anti-abuse routing signals, and player-submitted blocklists or reports.
                    </li>
                    <li style={LI_STYLE}>
                      <strong>Local Preferences:</strong> Graphics tier, audio levels, and language settings stored locally on your device.
                    </li>
                  </ul>
                  <h3 style={H3_STYLE}>2. Security &amp; Data Sharing</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>All network traffic uses encrypted HTTPS/WSS transport, and passwords are never stored in plaintext.</li>
                    <li style={LI_STYLE}>We never sell or rent personal data. Platform-managed features strictly operate within the host platform’s official SDK rules.</li>
                  </ul>
                  <h3 style={H3_STYLE}>3. Your Rights &amp; Contact</h3>
                  <p style={P_STYLE}>
                    You may access, update, or permanently delete your account anytime inside the game (0 personal records retained after deletion). For GDPR, CCPA, or children’s privacy inquiries, contact <code style={CODE_STYLE}>support@wzdong.xyz</code>.
                  </p>
                </>
              )}
            </div>
          )}

          {activeSection === 'terms' && (
            <div style={SECTION_STYLE} data-testid="legal-content-terms">
              {isZh ? (
                <>
                  <p style={P_STYLE}>
                    访问或游玩<strong>《云链浮迹》（Sky Chain Parkour）</strong>即表示您同意遵守本服务条款。本游戏授予您个人、非商业、可撤销的游玩许可。
                  </p>
                  <h3 style={H3_STYLE}>1. 公平竞技与行为规范</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>严禁使用外挂、加速器、物理篡改工具或自动化脚本伪造排行榜成绩。</li>
                    <li style={LI_STYLE}>严禁对联机中继服务器或 API 发起恶意攻击、探测或刷流量行为。</li>
                    <li style={LI_STYLE}>严禁在公开房间内进行骚扰、辱骂、冒充官方或恶意破坏队友体验。</li>
                  </ul>
                  <h3 style={H3_STYLE}>2. 昵称与社区安全审核</h3>
                  <p style={P_STYLE}>
                    玩家昵称与公开房间名须符合社区规范，并受敏感词过滤及举报机制约束。您可在多人大厅一键拉黑或举报违规玩家；对于违规内容，我们有权重置或封禁处理。
                  </p>
                  <h3 style={H3_STYLE}>3. 虚拟进度与免责说明</h3>
                  <p style={P_STYLE}>
                    游戏内海拔记录、登顶耗时、成就与披风外观均为虚拟进度，无现实货币价值，不可兑换现金或场外交易。在线服务按“现状”提供，如有申诉或支持需求请联系 <code style={CODE_STYLE}>support@wzdong.xyz</code>。
                  </p>
                </>
              ) : (
                <>
                  <p style={P_STYLE}>
                    By accessing or playing <strong>Sky Chain Parkour</strong>, you agree to these Terms of Service. We grant you a personal, non-exclusive, revocable license for non-commercial entertainment.
                  </p>
                  <h3 style={H3_STYLE}>1. Fair Play &amp; Acceptable Conduct</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>Do not use speedhacks, physics tampering, memory editors, or bots to falsify leaderboard records.</li>
                    <li style={LI_STYLE}>Do not flood, probe, or disrupt multiplayer WebSocket relays, APIs, or other players.</li>
                    <li style={LI_STYLE}>Do not harass, impersonate staff, or intentionally grief teammates in public lobbies.</li>
                  </ul>
                  <h3 style={H3_STYLE}>2. UGC &amp; Moderation</h3>
                  <p style={P_STYLE}>
                    Nicknames and public room names are subject to profanity filtering and community moderation. Players can block or report disruptive users directly in lobbies, and violating names or accounts may be reset or suspended.
                  </p>
                  <h3 style={H3_STYLE}>3. Virtual Progress &amp; Disclaimers</h3>
                  <p style={P_STYLE}>
                    Altitudes, summit times, achievements, and cosmetic capes are virtual progress with no cash value. Online services are provided “as is”. For appeals or support, contact <code style={CODE_STYLE}>support@wzdong.xyz</code>.
                  </p>
                </>
              )}
            </div>
          )}

          {activeSection === 'account-deletion' && (
            <div style={SECTION_STYLE} data-testid="legal-content-account-deletion">
              {isZh ? (
                <>
                  <p style={P_STYLE}>
                    所有玩家均可随时在游戏内一键永久注销账号，并彻底清空 100% 关联的云端数据（即时生效、不可撤销）。
                  </p>
                  <h3 style={H3_STYLE}>应用内一键注销步骤</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>1. 登录您希望删除的账号（支持正式邮箱账号与游客账号）。</li>
                    <li style={LI_STYLE}>2. 在主菜单打开<strong>账号（Account）</strong>面板并切换至<strong>安全与注销</strong>。</li>
                    <li style={LI_STYLE}>3. 点击<strong>永久注销账号</strong>并完成二次确认，即刻撤销会话并清除服务器全部记录。</li>
                  </ul>
                  <div style={CALLOUT_STYLE}>
                    <strong>永久清空范围（注销后留存 0 条个人数据）：</strong>
                    账号凭证（邮箱/密码哈希/令牌）、个人资料（昵称/头像/披风/好友码）、排行榜与历史成绩、好友及拉黑名单。
                  </div>
                  <h3 style={H3_STYLE}>离线 / 邮件删除申请</h3>
                  <p style={P_STYLE}>
                    若您无法登录客户端，可发送邮件至 <code style={CODE_STYLE}>support@wzdong.xyz</code>（标题注明“账号永久删除申请”，附注册邮箱或好友码及昵称），核验后将在 48 小时内完成清空并回复确认。
                  </p>
                </>
              ) : (
                <>
                  <p style={P_STYLE}>
                    Players can permanently erase their account and 100% of associated cloud data directly inside the game at any time. In-app deletion is immediate and irreversible.
                  </p>
                  <h3 style={H3_STYLE}>Instant 1-Click In-App Deletion</h3>
                  <ul style={UL_STYLE}>
                    <li style={LI_STYLE}>1. Sign in to the account you want to erase (supports both registered email and guest accounts).</li>
                    <li style={LI_STYLE}>2. Open <strong>Account</strong> from the main menu and navigate to <strong>Safety &amp; Deletion</strong>.</li>
                    <li style={LI_STYLE}>3. Click <strong>Request Permanent Account Deletion</strong> and confirm to immediately revoke tokens and wipe all server records.</li>
                  </ul>
                  <div style={CALLOUT_STYLE}>
                    <strong>Erased Immediately (0 Personal Records Retained):</strong>{' '}
                    Account identity &amp; credentials, profile (nickname, avatar, cape, friend code), leaderboard records &amp; achievements, and friends/block lists.
                  </div>
                  <h3 style={H3_STYLE}>Manual Email Deletion Request</h3>
                  <p style={P_STYLE}>
                    If you can no longer access the client, email <code style={CODE_STYLE}>support@wzdong.xyz</code> with subject <code style={CODE_STYLE}>Sky Chain Parkour - Account Deletion Request</code>, your registered email (or guest Friend Code), and nickname. Verified requests are erased within 48 hours.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
