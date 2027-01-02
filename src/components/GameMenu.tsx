import { useState, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  buildInviteUrl,
  clearError,
  clearWeakNotice,
  createRoom,
  gameSeconds,
  getActiveRoomRegion,
  getMenu,
  joinOrCreateRoom,
  joinRoom,
  leaveRoom,
  otherRegion,
  parseRoomInviteFromUrl,
  quickMatch,
  sendAction,
  setRegion,
  switchRegionAndRetry,
  watchSession,
} from '../network/syncProtocol';
import type { OnlineSession, RoomGameMode, ServerRegion } from '../network/syncProtocol';
import { AVATAR_PRESETS, type LeaderboardBoard } from '../network/authClient';
import { PHYSICS } from '../physics/constants';
import type { AIDifficulty } from '../physics/chaserAI';
import {
  normalizeQualityTier,
  QUALITY_PRESETS,
  useGameStore,
  type ChaseLeadMeters,
  type FpsCap,
  type QualityPreset,
  type ShadowQuality,
  type TouchControlsMode,
} from '../store/gameStore';
import { useAuthStore } from '../store/authStore';
import { soundEngine } from '../audio/soundEngine';
import {
  LOCALE_NAMES,
  SUPPORTED_LOCALES,
  useI18n,
  type Locale,
  type TranslationKey,
} from '../i18n';
import { tNetwork } from '../i18n/translations';
import {
  getPlatform,
  isNativeApp,
  openExternalUrl,
  quitApp,
  registerBackButtonHandler,
  toggleFullscreen,
} from '../platform/nativeBridge';
import { getPlatformCapabilities } from '../platform/platformAdapter';
import { safeExitPointerLock } from '../platform/iframeHardening';
import { getDiscordState, watchDiscordState } from '../platform/discordBridge';
import { PublicLobbyBrowser } from './PublicLobbyBrowser';
import type { AccountModalTab } from './AccountModal';
import type { LegalSection } from './LegalModal';
import { TapTapHealthNotice } from './TapTapAdOverlays';
import './menu.css';

function clearRoomInviteFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('server');
    url.searchParams.delete('region');
    const qs = url.searchParams.toString();
    history.replaceState(null, '', `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`);
  } catch {
    // ignore opaque-origin sandbox restrictions
  }
}

export type LocalPlay = 'solo' | 'local' | 'ai' | 'ai_chase';
type Page = 'home' | 'online' | 'create' | 'join' | 'browse' | 'offline' | 'ai_chase' | 'settings' | 'help';

const MODAL_EXTRA_I18N: Record<Locale, Record<string, string>> = {
  'zh-CN': {
    'common.you': '你',
  },
  'zh-TW': {
    'account.title': '帳號中心',
    'account.cloudProfile': '雲端帳號與檔案',
    'account.login': '登入',
    'account.loginSubmit': '登入帳號',
    'account.loginSuccess': '登入成功，歡迎回到雲端！',
    'account.register': '註冊帳號',
    'account.registerSubmit': '建立免費雲端帳號',
    'account.registerSuccess': '註冊成功！雲端檔案已建立。',
    'account.forgotPassword': '忘記密碼',
    'account.email': '電子信箱',
    'account.password': '密碼',
    'account.passwordMin': '密碼（至少 8 位）',
    'account.nickname': '玩家暱稱',
    'account.nicknamePlaceholder': '輸入你的雲端暱稱',
    'account.guestTrial': '一鍵遊客試玩（自動保存雲端戰績，隨時可綁定升級）',
    'account.guestBadge': '遊客試玩',
    'account.guestHint': '尚未綁定信箱，建議升級以跨裝置同步',
    'account.guestSuccess': '已進入遊客試玩模式，隨時可綁定信箱升級正式帳號！',
    'account.registeredBadge': '雲端正式號',
    'account.logout': '登出帳號',
    'account.tabProfile': '資料與戰績',
    'account.tabUpgrade': '綁定升級',
    'account.tabFriends': '好友',
    'account.tabSafety': '安全與註銷',
    'account.avatarPreset': '行者頭像預設',
    'account.capeColor': '披風配色',
    'account.saveProfile': '保存雲端資料',
    'account.profileSaved': '個人資料已同步至雲端。',
    'account.upgradeSubmit': '立即升級正式帳號',
    'account.upgradeSuccess': '升級成功！所有遊客戰績與紀錄已完整保留。',
    'account.friendCode': '好友碼',
    'account.friendCodeLabel': '好友碼',
    'account.friendCodeCopied': '好友碼已複製',
    'account.addFriend': '新增好友',
    'account.addFriendShort': '+好友',
    'account.friendPlaceholder': '輸入好友碼 (SKY...) 或暱稱',
    'account.noFriends': '暫無好友。分享你的好友碼或輸入好友暱稱即可新增！',
    'account.friendAdded': '已新增好友',
    'account.getResetCode': '取得重設碼',
    'account.confirmReset': '確認重設密碼',
    'account.resetCode': '重設碼',
    'account.resetCodeIssued': '一次性重設碼',
    'account.newPassword': '新密碼（至少 8 位）',
    'account.resetDone': '密碼已重設，請使用新密碼登入。',
    'account.currentPassword': '請輸入目前登入密碼',
    'account.deletedNotice': '帳號及所有雲端資料已永久刪除。',
    'leaderboard.title': '雲端排行榜',
    'leaderboard.summit': '登頂速通',
    'leaderboard.endless': '最高海拔',
    'leaderboard.chase': '追逐勝場',
    'leaderboard.global': '全球榜',
    'leaderboard.friends': '好友榜',
    'leaderboard.rank': '排名',
    'leaderboard.player': '行者',
    'leaderboard.time': '最快耗時',
    'leaderboard.altitude': '最高海拔',
    'leaderboard.wins': '勝場 / 勝率',
    'leaderboard.myPosition': '我的排名',
    'leaderboard.unranked': '暫未上榜',
    'leaderboard.empty': '暫無上榜紀錄，完成一局攀登或追逐即可登榜！',
    'leaderboard.loginForFriends': '請先登入帳號或遊客試玩以查看好友排行榜。',
    'leaderboard.friendAdded': '已新增好友',
    'leaderboard.blocked': '已封鎖玩家',
    'leaderboard.reported': '已收到對玩家的檢舉',
    'lobby.quickMatch': '一鍵快速匹配',
    'lobby.filterAll': '全部房間',
    'lobby.modeAny': '全部模式',
    'lobby.modeCoop': '經典鐵鏈',
    'lobby.modeChase': '多人追逐',
    'lobby.casual': '存檔點',
    'lobby.hardcore': '硬核',
    'lobby.host': '房主',
    'lobby.join': '加入',
    'lobby.unlockJoin': '憑密加入',
    'lobby.passwordProtected': '密碼保護',
    'lobby.enterPasswordFor': '輸入房間密碼',
    'lobby.passwordPlaceholder': '請輸入房間密碼',
    'lobby.searching': '正在搜尋公開房間…',
    'lobby.noRooms': '目前沒有等待中的公開房間，點擊上方「一鍵快速匹配」立即開房！',
    'lobby.loadFailed': '無法取得公開房間列表',
    'safety.block': '封鎖',
    'safety.unblock': '解除封鎖',
    'safety.report': '檢舉',
    'safety.blocklistTitle': '已封鎖玩家列表',
    'safety.noBlocks': '你目前沒有封鎖任何玩家。',
    'safety.dangerZone': '危險操作：永久刪除帳號與全部雲端資料',
    'safety.deleteOpenBtn': '申請永久註銷帳號',
    'safety.deleteDoubleConfirm': '二次確認：永久刪除後無法恢復',
    'safety.deleteConfirmBtn': '確認永久刪除帳號',
    'safety.typeDeleteHint': '請輸入 DELETE 以確認永久刪除',
    'stats.bestAltitude': '最高海拔',
    'stats.bestSummit': '最快登頂',
    'stats.bestEndless': '無盡紀錄',
    'stats.chaseWins': '追逐勝場 (AI/連線)',
    'stats.achievements': '已解鎖成就',
    'common.actions': '操作',
    'common.or': '或',
    'common.remove': '移除',
    'common.saving': '儲存中…',
    'common.deleting': '正在刪除…',
    'common.you': '你',
  },
  en: {
    'account.title': 'Account Center',
    'account.cloudProfile': 'Cloud Account & Profile',
    'account.login': 'Sign In',
    'account.loginSubmit': 'Sign In',
    'account.loginSuccess': 'Signed in! Welcome back to the sky.',
    'account.register': 'Register',
    'account.registerSubmit': 'Create Free Cloud Account',
    'account.registerSuccess': 'Account created! Cloud profile ready.',
    'account.forgotPassword': 'Reset Password',
    'account.email': 'Email',
    'account.password': 'Password',
    'account.passwordMin': 'Password (min 8 chars)',
    'account.nickname': 'Player Nickname',
    'account.nicknamePlaceholder': 'Enter your cloud nickname',
    'account.guestTrial': '1-Click Guest Trial (saves cloud stats, upgrade anytime)',
    'account.guestBadge': 'Guest',
    'account.guestHint': 'Not bound to an email yet — upgrade to sync across devices',
    'account.guestSuccess': 'Guest session ready! Bind an email anytime to upgrade.',
    'account.registeredBadge': 'Cloud Account',
    'account.logout': 'Sign Out',
    'account.tabProfile': 'Profile & Stats',
    'account.tabUpgrade': 'Upgrade Account',
    'account.tabFriends': 'Friends',
    'account.tabSafety': 'Safety & Deletion',
    'account.avatarPreset': 'Climber Avatar Preset',
    'account.capeColor': 'Cape Color',
    'account.saveProfile': 'Save Cloud Profile',
    'account.profileSaved': 'Profile synced to cloud.',
    'account.upgradeSubmit': 'Upgrade to Full Account',
    'account.upgradeSuccess': 'Upgraded! All guest stats and runs preserved.',
    'account.friendCode': 'Friend Code',
    'account.friendCodeLabel': 'Friend Code',
    'account.friendCodeCopied': 'Friend code copied',
    'account.addFriend': 'Add Friend',
    'account.addFriendShort': '+Friend',
    'account.friendPlaceholder': 'Friend code (SKY...) or nickname',
    'account.noFriends': 'No friends yet. Share your friend code or search by nickname!',
    'account.friendAdded': 'Friend added',
    'account.getResetCode': 'Get Reset Code',
    'account.confirmReset': 'Confirm Password Reset',
    'account.resetCode': 'Reset Code',
    'account.resetCodeIssued': 'One-Time Reset Code',
    'account.newPassword': 'New Password (min 8 chars)',
    'account.resetDone': 'Password reset complete. Sign in with your new password.',
    'account.recoveryFriendCode': 'Friend Code / Recovery Key (SKYxxxxxx from Profile)',
    'account.currentPassword': 'Enter current password',
    'account.deletedNotice': 'Account and all cloud data permanently deleted.',
    'account.invalidNickname': 'Invalid nickname or blocked term.',
    'leaderboard.title': 'Cloud Leaderboards',
    'leaderboard.summit': 'Summit Speedrun',
    'leaderboard.endless': 'Peak Altitude',
    'leaderboard.chase': 'Chase Wins',
    'leaderboard.global': 'Global',
    'leaderboard.friends': 'Friends',
    'leaderboard.rank': 'Rank',
    'leaderboard.player': 'Climber',
    'leaderboard.time': 'Best Time',
    'leaderboard.altitude': 'Peak Altitude',
    'leaderboard.wins': 'Wins / Rate',
    'leaderboard.myPosition': 'My Rank',
    'leaderboard.unranked': 'Unranked',
    'leaderboard.empty': 'No entries yet — complete a climb or chase match to place!',
    'leaderboard.loginForFriends': 'Sign in or try Guest Mode to view your Friends leaderboard.',
    'leaderboard.friendAdded': 'Added friend',
    'leaderboard.blocked': 'Blocked player',
    'leaderboard.reported': 'Report submitted for player',
    'lobby.quickMatch': '1-Click Quick Match',
    'lobby.filterAll': 'All Rooms',
    'lobby.modeAny': 'All Modes',
    'lobby.modeCoop': 'Chain Co-op',
    'lobby.modeChase': 'Online Chase',
    'lobby.casual': 'Checkpoints',
    'lobby.hardcore': 'Hardcore',
    'lobby.host': 'Host',
    'lobby.join': 'Join',
    'lobby.unlockJoin': 'Unlock & Join',
    'lobby.passwordProtected': 'Password Protected',
    'lobby.enterPasswordFor': 'Enter Room Password',
    'lobby.passwordPlaceholder': 'Enter room password',
    'lobby.searching': 'Searching public rooms...',
    'lobby.noRooms': 'No open public rooms right now. Click Quick Match to create one!',
    'lobby.loadFailed': 'Could not load public room list',
    'lobby.hiddenBlocked': 'Rooms hidden by your blocklist',
    'safety.block': 'Block',
    'safety.unblock': 'Unblock',
    'safety.report': 'Report',
    'safety.blocklistTitle': 'Blocked Players',
    'safety.noBlocks': 'No blocked players. You can block or report from Leaderboards or Lobbies.',
    'safety.blockedHost': 'Blocked host',
    'safety.reportedRoom': 'Report submitted',
    'safety.loginToBlock': 'Sign in to save blocked players to your cloud blocklist',
    'safety.blockFailed': 'Failed to block player',
    'safety.reportFailed': 'Failed to submit report',
    'safety.dangerZone': 'Danger Zone: Permanently Delete Account & All Cloud Data',
    'safety.deleteOpenBtn': 'Request Permanent Account Deletion',
    'safety.deleteDoubleConfirm': 'Final Confirmation: Permanent & Irreversible',
    'safety.deleteConfirmBtn': 'Permanently Delete Account',
    'safety.typeDeleteHint': 'Type DELETE to confirm permanent deletion',
    'stats.bestAltitude': 'Peak Alt',
    'stats.bestSummit': 'Best Summit',
    'stats.bestEndless': 'Endless Best',
    'stats.chaseWins': 'Chase Wins (AI/Online)',
    'stats.achievements': 'Achievements',
    'common.actions': 'Actions',
    'common.or': 'or',
    'common.remove': 'Remove',
    'common.saving': 'Saving...',
    'common.deleting': 'Deleting...',
    'common.you': 'You',
  },
  ja: {
    'account.title': 'アカウントセンター',
    'account.cloudProfile': 'クラウドアカウント＆プロフィール',
    'account.login': 'ログイン',
    'account.loginSubmit': 'ログイン',
    'account.loginSuccess': 'ログインしました！',
    'account.register': '新規登録',
    'account.registerSubmit': '無料クラウドアカウント作成',
    'account.registerSuccess': '登録完了！クラウドプロフィールを作成しました。',
    'account.forgotPassword': 'パスワード再設定',
    'account.email': 'メールアドレス',
    'account.password': 'パスワード',
    'account.passwordMin': 'パスワード（8文字以上）',
    'account.nickname': 'ニックネーム',
    'account.nicknamePlaceholder': 'クラウド用ニックネームを入力',
    'account.guestTrial': 'ワンクリック・ゲスト体験（クラウド記録対応・いつでも昇格可）',
    'account.guestBadge': 'ゲスト',
    'account.guestHint': 'メール未連携です。正式アカウントへ昇格すると端末間で同期できます',
    'account.guestSuccess': 'ゲスト体験を開始しました！いつでも正式アカウントに昇格できます。',
    'account.registeredBadge': '正式アカウント',
    'account.logout': 'ログアウト',
    'account.tabProfile': 'プロフィール',
    'account.tabUpgrade': '正式昇格',
    'account.tabFriends': 'フレンド',
    'account.tabSafety': '安全・アカウント削除',
    'account.avatarPreset': 'アバタープリセット',
    'account.capeColor': 'マントカラー',
    'account.saveProfile': 'クラウドに保存',
    'account.profileSaved': 'プロフィールをクラウドに同期しました。',
    'account.upgradeSubmit': '正式アカウントへ昇格',
    'account.upgradeSuccess': '昇格完了！ゲスト記録はすべて引き継がれました。',
    'account.friendCode': 'フレンドコード',
    'account.friendCodeLabel': 'フレンドコード',
    'account.friendCodeCopied': 'フレンドコードをコピーしました',
    'account.addFriend': 'フレンド追加',
    'account.addFriendShort': '+追加',
    'account.friendPlaceholder': 'フレンドコード (SKY...) または名前',
    'account.noFriends': 'フレンドはまだいません。コードを共有して追加しましょう！',
    'account.friendAdded': 'フレンドを追加しました',
    'account.getResetCode': '再設定コード取得',
    'account.confirmReset': 'パスワードを再設定',
    'account.resetCode': '再設定コード',
    'account.resetCodeIssued': 'ワンタイム再設定コード',
    'account.newPassword': '新しいパスワード（8文字以上）',
    'account.resetDone': 'パスワードを再設定しました。新しいパスワードでログインしてください。',
    'account.currentPassword': '現在のパスワードを入力',
    'account.deletedNotice': 'アカウントと全クラウドデータを完全削除しました。',
    'leaderboard.title': 'クラウドランキング',
    'leaderboard.summit': '登頂タイム',
    'leaderboard.endless': '最高到達高度',
    'leaderboard.chase': 'チェイス勝利数',
    'leaderboard.global': 'グローバル',
    'leaderboard.friends': 'フレンド',
    'leaderboard.rank': '順位',
    'leaderboard.player': 'プレイヤー',
    'leaderboard.time': '最速タイム',
    'leaderboard.altitude': '最高高度',
    'leaderboard.wins': '勝利 / 勝率',
    'leaderboard.myPosition': '自分の順位',
    'leaderboard.unranked': '圏外',
    'leaderboard.empty': '記録がまだありません。プレイしてランキングに名を刻みましょう！',
    'leaderboard.loginForFriends': 'フレンドランキングを見るにはログインまたはゲスト参加してください。',
    'leaderboard.friendAdded': 'フレンドを追加',
    'leaderboard.blocked': 'プレイヤーをブロックしました',
    'leaderboard.reported': '通報を受け付けました',
    'lobby.quickMatch': 'ワンクリック・クイックマッチ',
    'lobby.filterAll': 'すべてのルーム',
    'lobby.modeAny': '全モード',
    'lobby.modeCoop': 'チェーン協力',
    'lobby.modeChase': 'オンラインチェイス',
    'lobby.casual': 'チェックポイント',
    'lobby.hardcore': 'ハードコア',
    'lobby.host': 'ホスト',
    'lobby.join': '参加',
    'lobby.unlockJoin': 'パスワード参加',
    'lobby.passwordProtected': 'パスワード保護',
    'lobby.enterPasswordFor': 'ルームパスワード入力',
    'lobby.passwordPlaceholder': 'パスワードを入力',
    'lobby.searching': '公開ルームを検索中…',
    'lobby.noRooms': '待機中の公開ルームはありません。「クイックマッチ」ですぐに開始できます！',
    'lobby.loadFailed': '公開ルーム一覧を取得できませんでした',
    'safety.block': 'ブロック',
    'safety.unblock': 'ブロック解除',
    'safety.report': '通報',
    'safety.blocklistTitle': 'ブロック中のプレイヤー',
    'safety.noBlocks': 'ブロック中のプレイヤーはいません。',
    'safety.dangerZone': '危険な操作：アカウントと全クラウドデータの完全削除',
    'safety.deleteOpenBtn': 'アカウント完全削除を申請',
    'safety.deleteDoubleConfirm': '最終確認：削除後は復元できません',
    'safety.deleteConfirmBtn': 'アカウントを完全削除する',
    'safety.typeDeleteHint': '確認のため DELETE と入力してください',
    'stats.bestAltitude': '最高高度',
    'stats.bestSummit': '最速登頂',
    'stats.bestEndless': 'エンドレス記録',
    'stats.chaseWins': 'チェイス勝利 (AI/対戦)',
    'stats.achievements': '解除済み実績',
    'common.actions': '操作',
    'common.or': 'または',
    'common.remove': '削除',
    'common.saving': '保存中…',
    'common.deleting': '削除中…',
    'common.you': 'あなた',
  },
};

export function createModalTranslator(
  locale: Locale,
  translate: (key: TranslationKey, params?: Record<string, string | number>) => string
): (key: string, fallback?: string) => string {
  const extra = MODAL_EXTRA_I18N[locale] ?? {};
  return (key: string, fallback?: string) => {
    if (extra[key]) return extra[key];
    const direct = translate(key as TranslationKey);
    if (direct !== key) return direct;
    return fallback ?? key;
  };
}

const MENU_COPY: Record<
  Locale,
  {
    cnHint: string;
    cfHint: string;
    roomNameLabel: string;
    roomNamePlaceholder: string;
    roomPasswordLabel: string;
    roomPasswordPlaceholder: string;
    optionalTag: string;
    lockedBadge: string;
    joinPasswordPlaceholder: string;
    coopSummary: string;
    chaseSummary: string;
    aiChaseDesc: string;
    aiDiffNote: Record<AIDifficulty, string>;
    aiCountdownNote: string;
    chaseRuleHint: string;
    casualHint: string;
    hardcoreHint: string;
    publicHint: string;
    privateHint: string;
    routeLabel: string;
    cancel: string;
    helpLead: string;
    helpItems: [string, string][];
    helpOnlineNote: string;
    reportSent: string;
    blockedUser: string;
    loginToBlock: string;
    reportConfirm: string;
    blockConfirm: string;
    resetVoteBanner: string;
    resetAgree: string;
    resetAgreed: string;
    resetCancel: string;
    matchChasersWin: string;
    matchRunnerSummit: string;
    matchRunnerSurvived: string;
    matchTeamSummit: string;
    matchWaitingReconnect: string;
    matchGathering: string;
    matchReconnectNote: string;
    matchGatheringNote: string;
    matchLeaveConfirm: string;
    matchWaitHost: string;
    matchBackLobby: string;
    matchLeaveRoom: string;
    matchCaughtSummary: string;
    matchEscapedSummary: string;
    matchTeamSummitSummary: string;
    statusRunnerWin: string;
    statusCaught: string;
    statusChaserWin: string;
    statusChaserLose: string;
    statusSummit: string;
    statusOffline: string;
    statusLoaded: string;
    statusLoading: string;
  }
> = {
  'zh-CN': {
    cnHint: '四川直连 · 低延迟',
    cfHint: '443 端口 · 全球直达',
    roomNameLabel: '房间名称',
    roomNamePlaceholder: '可选，留空自动命名',
    roomPasswordLabel: '房间密码',
    roomPasswordPlaceholder: '可选，留空为无密码',
    optionalTag: '可选',
    lockedBadge: '已设密码',
    joinPasswordPlaceholder: '如房间已设密码请输入',
    coopSummary: `经典铁链合作 · 2–4 人 · 全员登上 ${PHYSICS.SUMMIT_ALTITUDE} 米神殿`,
    chaseSummary: '猫鼠追逐（无铁链）· 2–4 人 · 1 名逃跑者 vs 1–3 名追捕者',
    aiChaseDesc: `在三线并行的游龙空岛网中甩开 AI 追捕者，率先登上 ${PHYSICS.SUMMIT_ALTITUDE}m 苍穹神殿即逃脱胜利！AI 沿真实平台跑酷跳台追击，距离小于 1.35m 即被抓获。`,
    aiDiffNote: {
      standard: '标准巡猎 · 失误容错高，适合热身体验',
      pressure: '高压追击 · 精准选线连跳，节奏紧凑',
      hunter: '疾风猎手 · 全速截道预判，极限逃生挑战',
    },
    aiCountdownNote: '开局 3 秒倒计时后同步出发。',
    chaseRuleHint: '无铁链猫鼠追逐：1 名逃跑者领先 {m}m 开跑，追捕者享 6 秒起点门禁倒计时，贴近 ≤1.45m 即抓获！',
    casualHint: '坠落后全队回到最近的存档点。',
    hardcoreHint: '坠落后全队从起点重新攀登。',
    publicHint: ' 所有人可在列表中找到房间。',
    privateHint: ' 凭房间号或链接加入。',
    routeLabel: '线路',
    cancel: '取消',
    helpLead: '点击画面控制视角，滚轮调节距离，支持键盘鼠标 / 手柄 / 触屏。按 Esc 打开设置。',
    helpItems: [
      ['移动 / 跳跃', 'W A S D / 空格（短按小跳，长按高跳，空中支持大幅转向）'],
      ['攀上边缘 / 松手', 'W / S'],
      ['站稳后拉起队友', 'F 或鼠标右键'],
      ['返回存档点', 'R'],
      ['手柄操作', '左摇杆移动 · 右摇杆视角 · A 跳跃 · B 复位 · LB/RB 切镜头'],
      ['本地二号玩家', '方向键 / 回车（右 Ctrl 拉人）'],
    ],
    helpOnlineNote: '在线时按 R 提议全队复位，按 N 取消。所有人站上终点平台后通关。进局后退出会让队伍返回大厅。',
    reportSent: '已提交违规举报',
    blockedUser: '已屏蔽玩家',
    loginToBlock: '请先登录账号再管理云端屏蔽名单',
    reportConfirm: '举报玩家 {name} 的不当行为或昵称？',
    blockConfirm: '将玩家 {name} 加入屏蔽名单？',
    resetVoteBanner: '{name} 提议全队复位 {count}/{total} 同意 · {sec} 秒',
    resetAgree: 'R 同意',
    resetAgreed: '已同意',
    resetCancel: 'N 取消',
    matchChasersWin: '抓获！追捕者胜利',
    matchRunnerSummit: '逃脱成功！登顶神殿',
    matchRunnerSurvived: '逃脱成功！撑满倒计时',
    matchTeamSummit: '全队登顶',
    matchWaitingReconnect: '等待队友重连',
    matchGathering: '正在集结',
    matchReconnectNote: '已暂停攀登，断线席位保留 30 秒。',
    matchGatheringNote: '所有人加载完成后同时出发。',
    matchLeaveConfirm: '退出后全队将返回大厅，确定退出？',
    matchWaitHost: '等待房主操作返回大厅或重新开局',
    matchBackLobby: '返回大厅',
    matchLeaveRoom: '退出房间',
    matchCaughtSummary: '{catcher} 成功抓获逃跑者 {runner}！用时 {min} 分 {sec} 秒 · 逃跑海拔 {alt}m',
    matchEscapedSummary: '逃跑者 {runner} 甩开追捕赢得胜利！用时 {min} 分 {sec} 秒 · 逃跑海拔 {alt}m',
    matchTeamSummitSummary: '{count} 人抵达苍穹金色神殿 · 用时 {min} 分 {sec} 秒',
    statusRunnerWin: '逃脱胜',
    statusCaught: '被抓获',
    statusChaserWin: '追捕胜',
    statusChaserLose: '未抓获',
    statusSummit: '登顶',
    statusOffline: '断线',
    statusLoaded: '已就绪',
    statusLoading: '加载中',
  },
  'zh-TW': {
    cnHint: '四川直連 · 低延遲',
    cfHint: '443 埠 · 全球直達',
    roomNameLabel: '房間名稱',
    roomNamePlaceholder: '選填，留空自動命名',
    roomPasswordLabel: '房間密碼',
    roomPasswordPlaceholder: '選填，留空為無密碼',
    optionalTag: '選填',
    lockedBadge: '已設密碼',
    joinPasswordPlaceholder: '若房間設有密碼請輸入',
    coopSummary: `經典鐵鏈合作 · 2–4 人 · 全員登上 ${PHYSICS.SUMMIT_ALTITUDE} 公尺神殿`,
    chaseSummary: '貓鼠追逐（無鐵鏈）· 2–4 人 · 1 名逃跑者 vs 1–3 名追捕者',
    aiChaseDesc: `在三線並行的游龍空島網中甩開 AI 追捕者，率先登上 ${PHYSICS.SUMMIT_ALTITUDE}m 蒼穹神殿即逃脫勝利！距離小於 1.35m 即被抓獲。`,
    aiDiffNote: {
      standard: '標準巡獵 · 容錯較高，適合熱身體驗',
      pressure: '高壓追擊 · 精準選線連跳，節奏緊湊',
      hunter: '疾風獵手 · 全速截道預判，極限逃生挑戰',
    },
    aiCountdownNote: '開局 3 秒倒數後同步出發。',
    chaseRuleHint: '無鐵鏈貓鼠追逐：1 名逃跑者領先 {m}m 開跑，追捕者享 6 秒起點門禁倒數，貼近 ≤1.45m 即抓獲！',
    casualHint: '墜落後全隊回到最近的存檔點。',
    hardcoreHint: '墜落後全隊從起點重新攀登。',
    publicHint: ' 所有人可在列表中找到房間。',
    privateHint: ' 憑房間號或連結加入。',
    routeLabel: '線路',
    cancel: '取消',
    helpLead: '點擊畫面控制視角，滾輪調整距離，支援鍵鼠 / 手把 / 觸控。按 Esc 開啟設定。',
    helpItems: [
      ['移動 / 跳躍', 'W A S D / 空白鍵（短按小跳，長按高跳，空中可大幅轉向）'],
      ['攀上邊緣 / 鬆手', 'W / S'],
      ['站穩後拉起隊友', 'F 或滑鼠右鍵'],
      ['返回存檔點', 'R'],
      ['手把操作', '左搖桿移動 · 右搖桿視角 · A 跳躍 · B 重置 · LB/RB 切鏡頭'],
      ['本機雙人二號玩家', '方向鍵 / Enter（右 Ctrl 拉人）'],
    ],
    helpOnlineNote: '線上按 R 提議全隊重置，按 N 取消。全員站上終點平台即通關。',
    reportSent: '已提交檢舉',
    blockedUser: '已封鎖玩家',
    loginToBlock: '請先登入帳號再管理雲端封鎖名單',
    reportConfirm: '檢舉玩家 {name} 的不當行為或暱稱？',
    blockConfirm: '將玩家 {name} 加入封鎖名單？',
    resetVoteBanner: '{name} 提議全隊重置 {count}/{total} 同意 · {sec} 秒',
    resetAgree: 'R 同意',
    resetAgreed: '已同意',
    resetCancel: 'N 取消',
    matchChasersWin: '抓獲！追捕者勝利',
    matchRunnerSummit: '逃脫成功！登頂神殿',
    matchRunnerSurvived: '逃脫成功！撐滿倒數',
    matchTeamSummit: '全隊登頂',
    matchWaitingReconnect: '等待隊友重連',
    matchGathering: '正在集結',
    matchReconnectNote: '已暫停攀登，斷線席位保留 30 秒。',
    matchGatheringNote: '所有人載入完成後同時出發。',
    matchLeaveConfirm: '退出後全隊將返回大廳，確定退出？',
    matchWaitHost: '等待房主返回大廳或重新開局',
    matchBackLobby: '返回大廳',
    matchLeaveRoom: '退出房間',
    matchCaughtSummary: '{catcher} 成功抓獲逃跑者 {runner}！耗時 {min} 分 {sec} 秒 · 逃跑海拔 {alt}m',
    matchEscapedSummary: '逃跑者 {runner} 甩開追捕贏得勝利！耗時 {min} 分 {sec} 秒 · 逃跑海拔 {alt}m',
    matchTeamSummitSummary: '{count} 人抵達蒼穹金色神殿 · 耗時 {min} 分 {sec} 秒',
    statusRunnerWin: '逃脫勝',
    statusCaught: '被抓獲',
    statusChaserWin: '追捕勝',
    statusChaserLose: '未抓獲',
    statusSummit: '登頂',
    statusOffline: '斷線',
    statusLoaded: '已就緒',
    statusLoading: '載入中',
  },
  en: {
    cnHint: 'CN Direct · Low Latency',
    cfHint: 'Port 443 · Global Edge',
    roomNameLabel: 'Room Name',
    roomNamePlaceholder: 'Optional custom lobby title',
    roomPasswordLabel: 'Password',
    roomPasswordPlaceholder: 'Optional (leave blank for open)',
    optionalTag: 'Optional',
    lockedBadge: 'Password Locked',
    joinPasswordPlaceholder: 'Password (if required)',
    coopSummary: `Classic Chain Co-op · 2–4 Players · Reach the ${PHYSICS.SUMMIT_ALTITUDE}m Celestial Temple together`,
    chaseSummary: 'Online Chase (No Chain) · 2–4 Players · 1 Runner vs 1–3 Chasers',
    aiChaseDesc: `Outrun the pathfinding AI Chaser across the 3-lane sky islands and reach the ${PHYSICS.SUMMIT_ALTITUDE}m Celestial Temple to win! Getting within 1.35m means capture.`,
    aiDiffNote: {
      standard: 'Standard · Forgiving pace, great for warming up',
      pressure: 'Pressure · Sharp pathing & steady bunny-hop chase',
      hunter: 'Hunter · Relentless intercepting lines, intense escape',
    },
    aiCountdownNote: '3-second countdown before takeoff.',
    chaseRuleHint: 'No-chain chase: 1 Runner starts {m}m ahead; Chasers wait through a 6s start gate and capture within 1.45m.',
    casualHint: 'Team respawns at the latest unlocked checkpoint after a fall.',
    hardcoreHint: 'Team restarts from 0m after any fall.',
    publicHint: ' Listed in the Public Lobby browser.',
    privateHint: ' Join via 6-character code or invite link.',
    routeLabel: 'Route',
    cancel: 'Cancel',
    helpLead: 'Click to look, scroll to zoom. Supports KBM, Gamepad, and Touch. Press Esc for Settings.',
    helpItems: [
      ['Move / Jump', 'W A S D / Space (tap for short hop, hold for full jump, sharp air-steering)'],
      ['Ledge Mantle / Drop', 'W / S'],
      ['Winch / Brace Teammate', 'F or Right Click'],
      ['Return to Checkpoint', 'R'],
      ['Gamepad', 'Left Stick Move · Right Stick Look · A Jump · B Reset · LB/RB Camera'],
      ['Local Player 2', 'Arrow Keys / Enter (Right Ctrl to Winch)'],
    ],
    helpOnlineNote: 'Online: press R to propose team reset, N to cancel. All players stand on the summit platform to clear.',
    reportSent: 'Report submitted',
    blockedUser: 'Player blocked',
    loginToBlock: 'Sign in to manage your cloud blocklist',
    reportConfirm: 'Report player {name} for misconduct or inappropriate name?',
    blockConfirm: 'Add player {name} to your blocklist?',
    resetVoteBanner: '{name} proposed team reset ({count}/{total}) · {sec}s',
    resetAgree: 'R Agree',
    resetAgreed: 'Agreed',
    resetCancel: 'N Cancel',
    matchChasersWin: 'Captured! Chasers Win',
    matchRunnerSummit: 'Escaped! Summit Reached',
    matchRunnerSurvived: 'Escaped! Survived Timer',
    matchTeamSummit: 'Team Summit Clear',
    matchWaitingReconnect: 'Waiting for Reconnect',
    matchGathering: 'Syncing Players',
    matchReconnectNote: 'Climb paused — disconnected seat reserved for 30s.',
    matchGatheringNote: 'Match starts simultaneously once everyone loads.',
    matchLeaveConfirm: 'Leaving returns the squad to the lobby. Continue?',
    matchWaitHost: 'Waiting for host to rematch or return to lobby',
    matchBackLobby: 'Return to Lobby',
    matchLeaveRoom: 'Leave Room',
    matchCaughtSummary: '{catcher} captured {runner}! Time {min}m {sec}s · Peak {alt}m',
    matchEscapedSummary: '{runner} escaped the chase! Time {min}m {sec}s · Peak {alt}m',
    matchTeamSummitSummary: '{count} climbers reached the Celestial Temple · {min}m {sec}s',
    statusRunnerWin: 'Escaped',
    statusCaught: 'Caught',
    statusChaserWin: 'Captured',
    statusChaserLose: 'Missed',
    statusSummit: 'Summit',
    statusOffline: 'Offline',
    statusLoaded: 'Ready',
    statusLoading: 'Loading',
  },
  ja: {
    cnHint: '中国直結 · 低遅延',
    cfHint: '443 ポート · グローバル',
    roomNameLabel: 'ルーム名',
    roomNamePlaceholder: '任意（空欄で自動命名）',
    roomPasswordLabel: 'パスワード',
    roomPasswordPlaceholder: '任意（空欄で公開参加）',
    optionalTag: '任意',
    lockedBadge: 'パスワード保護',
    joinPasswordPlaceholder: 'パスワード（設定時のみ）',
    coopSummary: `クラシックチェーン協力 · 2–4人 · 全員で ${PHYSICS.SUMMIT_ALTITUDE}m 天空神殿へ`,
    chaseSummary: 'オンラインチェイス（鎖なし）· 2–4人 · 逃走者1名 vs 追跡者1–3名',
    aiChaseDesc: `3ルートの浮遊島を駆け上がりAI追跡者を振り切れ！${PHYSICS.SUMMIT_ALTITUDE}m 天空神殿到達で逃走勝利（1.35m以内で捕獲）。`,
    aiDiffNote: {
      standard: 'スタンダード · ウォームアップ向けの追跡速度',
      pressure: 'プレッシャー · 的確なルート選択と連続ジャンプ',
      hunter: 'ハンター · 全速先読み追跡の極限チェイス',
    },
    aiCountdownNote: '開始3秒カウントダウン後に同時スタート。',
    chaseRuleHint: '鎖なしチェイス：逃走者1名が {m}m 先行スタート、追跡者は6秒ゲート待機後に追跡（1.45m以内で捕獲）。',
    casualHint: '落下時は最新チェックポイントから全員復帰します。',
    hardcoreHint: '落下時はスタート地点からやり直しになります。',
    publicHint: ' 公開ロビー一覧に表示されます。',
    privateHint: ' ルームコードまたは招待リンクで参加します。',
    routeLabel: 'ルート',
    cancel: 'キャンセル',
    helpLead: 'クリックで視点操作、ホイールで距離調整。キーボード・ゲームパッド・タッチ対応。Escで設定。',
    helpItems: [
      ['移動 / ジャンプ', 'W A S D / Space（短押し小ジャンプ・長押し大ジャンプ・空中制御）'],
      ['段差登り / 手放し', 'W / S'],
      ['仲間を引き上げ', 'F または右クリック'],
      ['チェックポイント復帰', 'R'],
      ['ゲームパッド', '左スティック移動 · 右スティック視点 · A ジャンプ · B リセット · LB/RB カメラ'],
      ['ローカル2P', '矢印キー / Enter（右Ctrlで引き上げ）'],
    ],
    helpOnlineNote: 'オンラインではRで全員リセット提案、Nでキャンセル。全員が山頂に到達するとクリアです。',
    reportSent: '通報を送信しました',
    blockedUser: 'プレイヤーをブロックしました',
    loginToBlock: 'ブロック管理にはログインが必要です',
    reportConfirm: '{name} を通報しますか？',
    blockConfirm: '{name} をブロックリストに追加しますか？',
    resetVoteBanner: '{name} が全員リセットを提案 {count}/{total} 賛成 · 残り {sec} 秒',
    resetAgree: 'R 賛成',
    resetAgreed: '賛成済み',
    resetCancel: 'N 却下',
    matchChasersWin: '捕獲！追跡者チームの勝利',
    matchRunnerSummit: '逃走成功！神殿登頂',
    matchRunnerSurvived: '逃走成功！タイムアップまで生存',
    matchTeamSummit: '全員登頂クリア',
    matchWaitingReconnect: '仲間の再接続を待機中',
    matchGathering: 'メンバー同期中',
    matchReconnectNote: '進行を一時停止中（切断席を30秒保持します）。',
    matchGatheringNote: '全員の読み込み完了と同時にスタートします。',
    matchLeaveConfirm: '退出すると全員ロビーへ戻ります。続けますか？',
    matchWaitHost: 'ホストの操作を待っています',
    matchBackLobby: 'ロビーへ戻る',
    matchLeaveRoom: 'ルーム退出',
    matchCaughtSummary: '{catcher} が逃走者 {runner} を捕獲！タイム {min}分{sec}秒 · 到達高度 {alt}m',
    matchEscapedSummary: '逃走者 {runner} が逃げ切り勝利！タイム {min}分{sec}秒 · 到達高度 {alt}m',
    matchTeamSummitSummary: '{count} 名が天空神殿へ到達 · タイム {min}分{sec}秒',
    statusRunnerWin: '逃走勝',
    statusCaught: '捕獲',
    statusChaserWin: '捕獲勝',
    statusChaserLose: '未捕獲',
    statusSummit: '登頂',
    statusOffline: '切断',
    statusLoaded: '準備完了',
    statusLoading: '読込中',
  },
};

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
  const { locale, t } = useI18n();
  const copy = MENU_COPY[locale];

  return (
    <div className="rules">
      <div>
        <span>{t('menu.roomMode')}</span>
        {change ? (
          <div className="toggle">
            <button
              type="button"
              data-testid="mode-coop"
              aria-pressed={mode === 'coop'}
              onClick={() => {
                soundEngine.playUiClick();
                change({ mode: 'coop', casual, listed, chaseLeadMeters });
              }}
            >
              {t('menu.modeCoop')}
            </button>
            <button
              type="button"
              data-testid="mode-chase"
              aria-pressed={mode === 'chase'}
              onClick={() => {
                soundEngine.playUiClick();
                change({ mode: 'chase', casual, listed, chaseLeadMeters });
              }}
            >
              {t('menu.modeChase')}
            </button>
          </div>
        ) : (
          <b>{mode === 'chase' ? t('menu.modeChaseFull') : t('menu.modeCoopFull')}</b>
        )}
      </div>

      {mode === 'chase' ? (
        <div>
          <span>{t('menu.chaseLead')}</span>
          {change ? (
            <div className="toggle toggle-3">
              {([20, 30, 40] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`room-lead-${m}`}
                  aria-pressed={chaseLeadMeters === m}
                  onClick={() => {
                    soundEngine.playUiClick();
                    change({ mode, casual, listed, chaseLeadMeters: m });
                  }}
                >
                  {m}m
                </button>
              ))}
            </div>
          ) : (
            <b>{t('menu.chaseLeadSummary', { meters: chaseLeadMeters })}</b>
          )}
        </div>
      ) : (
        <div>
          <span>{t('menu.respawnRule')}</span>
          {change ? (
            <div className="toggle">
              <button
                type="button"
                aria-pressed={casual}
                onClick={() => {
                  soundEngine.playUiClick();
                  change({ mode, casual: true, listed, chaseLeadMeters });
                }}
              >
                {t('menu.ruleCheckpoints')}
              </button>
              <button
                type="button"
                aria-pressed={!casual}
                onClick={() => {
                  soundEngine.playUiClick();
                  change({ mode, casual: false, listed, chaseLeadMeters });
                }}
              >
                {t('menu.ruleHardcore')}
              </button>
            </div>
          ) : (
            <b>{casual ? t('menu.ruleCheckpoints') : t('menu.ruleHardcore')}</b>
          )}
        </div>
      )}

      <div>
        <span>{t('menu.roomVisibility')}</span>
        {change ? (
          <div className="toggle">
            <button
              type="button"
              data-testid="room-private-btn"
              aria-pressed={!listed}
              onClick={() => {
                soundEngine.playUiClick();
                change({ mode, casual, listed: false, chaseLeadMeters });
              }}
            >
              {t('menu.roomPrivate')}
            </button>
            <button
              type="button"
              data-testid="room-public-btn"
              aria-pressed={listed}
              onClick={() => {
                soundEngine.playUiClick();
                change({ mode, casual, listed: true, chaseLeadMeters });
              }}
            >
              {t('menu.roomPublic')}
            </button>
          </div>
        ) : (
          <b>{listed ? t('menu.roomPublic') : t('menu.roomPrivate')}</b>
        )}
      </div>
      <small>
        {mode === 'chase'
          ? copy.chaseRuleHint.replace('{m}', String(chaseLeadMeters))
          : casual
            ? copy.casualHint
            : copy.hardcoreHint}
        {listed ? copy.publicHint : copy.privateHint}
      </small>
    </div>
  );
}

function RouteSelector({ region, onChange }: { region: ServerRegion; onChange: (r: ServerRegion) => void }) {
  const { locale, t } = useI18n();
  const hints: Record<ServerRegion, string> = {
    cf: tNetwork(locale, 'net.cfRecommendedHint'),
    cn: tNetwork(locale, 'net.cnOptionalHint'),
  };
  const labels: Record<ServerRegion, string> = { cn: t('menu.cnServer'), cf: t('menu.cfServer') };

  return (
    <div className="route-bar" data-testid="route-selector">
      <span>{t('menu.serverRoute')}</span>
      <div className="toggle">
        {(['cf', 'cn'] as const).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={region === r}
            data-testid={`route-${r}`}
            onClick={() => {
              soundEngine.playUiClick();
              onChange(r);
            }}
            title={hints[r]}
          >
            <span>{labels[r]}</span>
            {r === 'cf' && (
              <span className="route-default-tag" data-testid="route-cf-default-badge">
                {tNetwork(locale, 'net.cfDefaultTag')}
              </span>
            )}
          </button>
        ))}
      </div>
      <small>{hints[region]}</small>
    </div>
  );
}

function Lobby({ s, noticeBanner }: { s: OnlineSession; noticeBanner: string }) {
  const { locale, t } = useI18n();
  const copy = MENU_COPY[locale];
  const user = useAuthStore((st) => st.user);
  const blockUser = useAuthStore((st) => st.blockUser);
  const reportUser = useAuthStore((st) => st.reportUser);
  const isBlocked = useAuthStore((st) => st.isBlocked);

  const host = s.slot === s.hostSlot;
  const me = s.members.find((m) => m.slot === s.slot)!;
  const enough = s.members.length > 1;
  const all = enough && s.members.every((m) => m.ready && m.online);
  const roomRegion = getActiveRoomRegion();
  const [notice, setNotice] = useState('');
  const [modFeedback, setModFeedback] = useState('');

  const regionLabel = roomRegion === 'cn' ? t('menu.cnServer') : t('menu.cfServer');
  const regionHint = roomRegion === 'cn' ? copy.cnHint : copy.cfHint;

  async function invite() {
    soundEngine.playUiClick();
    try {
      await navigator.clipboard.writeText(buildInviteUrl(s.roomId, roomRegion));
      setNotice(t('common.copied'));
    } catch {
      setNotice(t('menu.shareRoomCode'));
    }
    window.setTimeout(() => setNotice(''), 2500);
  }

  async function handleReportMember(name: string) {
    soundEngine.playUiClick();
    if (!window.confirm(copy.reportConfirm.replace('{name}', name))) return;
    try {
      await reportUser({
        targetNickname: name,
        roomId: s.roomId,
        category: 'harassment',
        details: `Lobby moderation report for "${name}"`,
      });
      setModFeedback(`${copy.reportSent}: ${name}`);
      window.setTimeout(() => setModFeedback(''), 3200);
    } catch {
      // error reflected in store if needed
    }
  }

  async function handleBlockMember(name: string) {
    soundEngine.playUiClick();
    if (!user) {
      setModFeedback(copy.loginToBlock);
      window.setTimeout(() => setModFeedback(''), 3200);
      return;
    }
    if (!window.confirm(copy.blockConfirm.replace('{name}', name))) return;
    try {
      await blockUser({ nickname: name, reason: 'lobby_block' });
      setModFeedback(`${copy.blockedUser}: ${name}`);
      window.setTimeout(() => setModFeedback(''), 3200);
    } catch {
      // ignore
    }
  }

  const roomMode: RoomGameMode = s.mode === 'chase' ? 'chase' : 'coop';
  const runnerSlot = s.runnerSlot ?? 0;
  const chaseLeadMeters: ChaseLeadMeters = s.chaseLeadMeters ?? 30;

  return (
    <>
      <div className="menu-row">
        <h2>{roomMode === 'chase' ? t('menu.chaseLobbyTitle') : t('menu.lobbyTitle')}</h2>
        <button
          className="quiet"
          data-testid="lobby-leave-btn"
          onClick={() => {
            soundEngine.playUiClick();
            leaveRoom();
          }}
        >
          {t('menu.leaveRoom')}
        </button>
      </div>
      <div className="route-badge" data-testid="lobby-region">
        {copy.routeLabel}：{regionLabel}（{regionHint}）
        {s.roomName ? ` · ${s.roomName}` : ''}
        {s.hasPassword ? ` · 🔒 ${copy.lockedBadge}` : ''}
      </div>
      {noticeBanner && <div className="lobby-notice">{noticeBanner}</div>}
      {modFeedback && (
        <div className="lobby-notice" data-testid="lobby-mod-feedback">
          {modFeedback}
        </div>
      )}
      <div className="room-code">
        <span>
          {t('menu.roomCode')} <strong data-testid="room-code">{s.roomId.toUpperCase()}</strong>
        </span>
        <button onClick={invite}>{notice || t('menu.copyInvite')}</button>
      </div>
      <div className="roster">
        {Array.from({ length: 4 }, (_, slot) => {
          const m = s.members.find((item) => item.slot === slot);
          const isRunner = roomMode === 'chase' && slot === runnerSlot;
          const blocked = m ? isBlocked(null, m.name) : false;
          return (
            <div key={slot} className={'member ' + (m ? '' : 'empty')}>
              <i>0{slot + 1}</i>
              {m ? (
                <>
                  <b>
                    {m.name}
                    {slot === s.slot ? ` ${t('common.you')}` : ''}
                  </b>
                  {roomMode === 'chase' && (
                    <span className={`role-pill ${isRunner ? 'role-runner' : 'role-chaser'}`}>
                      {isRunner ? t('hud.chaseRoleRunner') : t('hud.chaseRoleChaser')}
                    </span>
                  )}
                  <small className={m.online && m.ready ? 'ready' : ''}>
                    {!m.online
                      ? t('menu.statusDisconnected')
                      : slot === s.hostSlot
                        ? t('menu.host')
                        : m.ready
                          ? t('menu.statusReady')
                          : t('menu.statusNotReady')}
                  </small>
                  {host && roomMode === 'chase' && !isRunner && (
                    <button
                      type="button"
                      className="role-switch-btn"
                      data-testid={`assign-runner-${slot}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        sendAction({ type: 'assignRole', slot });
                      }}
                    >
                      {t('menu.assignRunner')}
                    </button>
                  )}
                  {slot !== s.slot && (
                    <div className="member-mod-actions">
                      <button
                        type="button"
                        className="mod-mini-btn"
                        data-testid={`lobby-report-${slot}`}
                        onClick={() => void handleReportMember(m.name)}
                      >
                        {t('menu.report')}
                      </button>
                      <button
                        type="button"
                        className="mod-mini-btn"
                        data-testid={`lobby-block-${slot}`}
                        disabled={blocked}
                        onClick={() => void handleBlockMember(m.name)}
                      >
                        {t('menu.block')}
                      </button>
                    </div>
                  )}
                  {host && slot !== s.slot && (
                    <button
                      title={`${t('menu.kick')} ${m.name}`}
                      className="kick"
                      onClick={() => {
                        soundEngine.playUiClick();
                        if (window.confirm(t('menu.kickConfirm', { name: m.name }))) {
                          sendAction({ type: 'kick', slot });
                        }
                      }}
                    >
                      {t('menu.kick')}
                    </button>
                  )}
                </>
              ) : (
                <span>{t('common.emptySlot')}</span>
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
        {!enough ? t('menu.minPlayersHint') : all ? t('menu.allReadyHint') : t('menu.waitingReadyHint')}
      </small>
      {host ? (
        <button
          className="primary"
          data-testid="lobby-start-btn"
          disabled={!all}
          onClick={() => {
            soundEngine.playUiClick();
            sendAction({ type: 'start' });
          }}
        >
          {roomMode === 'chase' ? t('menu.startChaseGame') : t('menu.startGame')}
        </button>
      ) : (
        <button
          className="primary"
          data-testid="lobby-ready-btn"
          onClick={() => {
            soundEngine.playUiClick();
            sendAction({ type: 'ready', ready: !me.ready });
          }}
        >
          {me.ready ? t('menu.unready') : t('menu.ready')}
        </button>
      )}
    </>
  );
}

function MenuSettingsPanel() {
  const { locale, setLocale, t } = useI18n();
  const capabilities = useMemo(() => getPlatformCapabilities(), []);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const renderScale = useGameStore((s) => s.renderScale);
  const shadowQuality = useGameStore((s) => s.shadowQuality);
  const bloomEnabled = useGameStore((s) => s.bloomEnabled);
  const grassDensity = useGameStore((s) => s.grassDensity);
  const fpsCap = useGameStore((s) => s.fpsCap);
  const touchControlsMode = useGameStore((s) => s.touchControlsMode);
  const muted = useGameStore((s) => s.muted);
  const bgmVolume = useGameStore((s) => s.bgmVolume);
  const sfxVolume = useGameStore((s) => s.sfxVolume);

  const setQualityTier = useGameStore((s) => s.setQualityTier);
  const setRenderScale = useGameStore((s) => s.setRenderScale);
  const setShadowQuality = useGameStore((s) => s.setShadowQuality);
  const setBloomEnabled = useGameStore((s) => s.setBloomEnabled);
  const setGrassDensity = useGameStore((s) => s.setGrassDensity);
  const setFpsCap = useGameStore((s) => s.setFpsCap);
  const setTouchControlsMode = useGameStore((s) => s.setTouchControlsMode);
  const toggleMuted = useGameStore((s) => s.toggleMuted);
  const setBgmVolume = useGameStore((s) => s.setBgmVolume);
  const setSfxVolume = useGameStore((s) => s.setSfxVolume);
  const replayOnboarding = useGameStore((s) => s.replayOnboarding);

  const preset = normalizeQualityTier(qualityTier);
  const tierLabels: Record<QualityPreset, string> = {
    battery: t('settings.tierBattery'),
    smooth: t('settings.tierSmooth'),
    high: t('settings.tierHigh'),
    ultra: t('settings.tierUltra'),
  };
  const shadowLabels: Record<ShadowQuality, string> = {
    off: t('settings.shadowOff'),
    low: t('settings.shadowLow'),
    medium: t('settings.shadowMedium'),
    high: t('settings.shadowHigh'),
  };

  return (
    <div className="menu-settings-panel" data-testid="menu-settings-panel">
      <h2>{t('settings.title')}</h2>

      <div className="settings-section">
        <div className="settings-label">{t('settings.language')}</div>
        <div className="settings-pill-grid">
          {SUPPORTED_LOCALES.map((loc) => (
            <button
              key={loc}
              type="button"
              className={`settings-pill ${locale === loc ? 'active' : ''}`}
              data-testid={`settings-lang-${loc}`}
              aria-pressed={locale === loc}
              onClick={() => {
                soundEngine.playUiClick();
                setLocale(loc);
              }}
            >
              {LOCALE_NAMES[loc]}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-label">{t('settings.graphicsPreset')}</div>
        <div className="settings-pill-grid">
          {QUALITY_PRESETS.map((tier) => (
            <button
              key={tier}
              type="button"
              className={`settings-pill ${preset === tier ? 'active' : ''}`}
              data-testid={`settings-tier-${tier}`}
              aria-pressed={preset === tier}
              onClick={() => {
                soundEngine.playUiClick();
                setQualityTier(tier);
              }}
            >
              {tierLabels[tier]}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-slider-row">
        <label>
          <span>{t('settings.renderScale')}</span>
          <b>{Math.round(renderScale * 100)}%</b>
        </label>
        <input
          type="range"
          min={0.65}
          max={1.5}
          step={0.05}
          value={renderScale}
          onChange={(e) => setRenderScale(Number(e.target.value))}
        />
      </div>

      <div className="settings-section">
        <div className="settings-label">{t('settings.shadowQuality')}</div>
        <div className="settings-pill-grid">
          {(['off', 'low', 'medium', 'high'] as const).map((sq) => (
            <button
              key={sq}
              type="button"
              className={`settings-pill ${shadowQuality === sq ? 'active' : ''}`}
              aria-pressed={shadowQuality === sq}
              onClick={() => {
                soundEngine.playUiClick();
                setShadowQuality(sq);
              }}
            >
              {shadowLabels[sq]}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-slider-row">
        <label>
          <span>{t('settings.grassDensity')}</span>
          <b>{Math.round(grassDensity * 100)}%</b>
        </label>
        <input
          type="range"
          min={0.25}
          max={1}
          step={0.05}
          value={grassDensity}
          onChange={(e) => setGrassDensity(Number(e.target.value))}
        />
      </div>

      <div className="settings-inline-row">
        <span>{t('settings.bloom')}</span>
        <button
          type="button"
          className={`settings-pill ${bloomEnabled ? 'active' : ''}`}
          aria-pressed={bloomEnabled}
          onClick={() => {
            soundEngine.playUiClick();
            setBloomEnabled(!bloomEnabled);
          }}
        >
          {bloomEnabled ? t('common.on') : t('common.off')}
        </button>
      </div>

      <div className="settings-section">
        <div className="settings-label">{t('settings.fpsCap')}</div>
        <div className="settings-pill-grid">
          {([30, 60, 120, 0] as FpsCap[]).map((cap) => (
            <button
              key={cap}
              type="button"
              className={`settings-pill ${fpsCap === cap ? 'active' : ''}`}
              aria-pressed={fpsCap === cap}
              onClick={() => {
                soundEngine.playUiClick();
                setFpsCap(cap);
              }}
            >
              {cap === 0 ? t('settings.fpsUncapped') : `${cap} FPS`}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-label">{t('settings.touchControls')}</div>
        <div className="settings-pill-grid cols-3">
          {(['auto', 'on', 'off'] as TouchControlsMode[]).map((tm) => (
            <button
              key={tm}
              type="button"
              className={`settings-pill ${touchControlsMode === tm ? 'active' : ''}`}
              data-testid={`settings-touch-${tm}`}
              aria-pressed={touchControlsMode === tm}
              onClick={() => {
                soundEngine.playUiClick();
                setTouchControlsMode(tm);
              }}
            >
              {tm === 'auto' ? t('settings.touchAuto') : tm === 'on' ? t('settings.touchOn') : t('settings.touchOff')}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-slider-row">
        <label>
          <span>{t('settings.bgmVolume')}</span>
          <b>{muted ? t('hud.muted') : `${Math.round(bgmVolume * 100)}%`}</b>
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={bgmVolume}
          onChange={(e) => setBgmVolume(Number(e.target.value))}
        />
      </div>

      <div className="settings-slider-row">
        <label>
          <span>{t('settings.sfxVolume')}</span>
          <b>{muted ? t('hud.muted') : `${Math.round(sfxVolume * 100)}%`}</b>
        </label>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={sfxVolume}
          onChange={(e) => setSfxVolume(Number(e.target.value))}
        />
      </div>

      <div className="settings-inline-row">
        <button
          type="button"
          className="settings-pill"
          onClick={() => {
            soundEngine.playUiClick();
            toggleMuted();
          }}
        >
          {muted ? t('hud.muted') : t('hud.sound')}
        </button>
        <button
          type="button"
          className="settings-pill"
          onClick={() => {
            soundEngine.playUiClick();
            replayOnboarding();
          }}
        >
          {t('settings.replayTutorial')}
        </button>
        {capabilities.allowCustomFullscreen && (
          <button
            type="button"
            className="settings-pill"
            data-testid="menu-fullscreen-btn"
            onClick={() => {
              soundEngine.playUiClick();
              void toggleFullscreen();
            }}
          >
            {locale.startsWith('zh') ? '全屏' : locale === 'ja' ? '全画面' : 'Fullscreen'}
          </button>
        )}
      </div>
    </div>
  );
}

export function GameMenu({
  start,
  onOpenAccount,
  onOpenLeaderboard,
  onOpenLegal,
}: {
  start: (mode: LocalPlay, chaseOpts?: { leadMeters: ChaseLeadMeters; difficulty: AIDifficulty }) => void;
  onOpenAccount?: (tab?: AccountModalTab) => void;
  onOpenLeaderboard?: (board?: LeaderboardBoard) => void;
  onOpenLegal?: (section: LegalSection) => void;
}) {
  const { locale, setLocale, t } = useI18n();
  const copy = MENU_COPY[locale];
  const modalT = useMemo(() => createModalTranslator(locale, t), [locale, t]);
  const capabilities = useMemo(() => getPlatformCapabilities(), []);
  const discordState = useSyncExternalStore(watchDiscordState, getDiscordState, getDiscordState);

  const {
    session: s,
    status,
    statusDetail,
    error,
    errorCanSwitch,
    region,
    lobbyNotice,
    weakNotice,
    weakNoticeNonce,
  } = useSyncExternalStore(watchSession, getMenu);
  const [weakVisible, setWeakVisible] = useState(false);
  const [weakFading, setWeakFading] = useState(false);
  const user = useAuthStore((st) => st.user);
  const isGuest = useAuthStore((st) => st.isGuest);

  const invitation = parseRoomInviteFromUrl();
  const [page, setPage] = useState<Page>(invitation.roomId ? 'join' : 'home');
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(invitation.roomId?.toUpperCase() || '');
  const [joinPassword, setJoinPassword] = useState('');
  const [roomMode, setRoomMode] = useState<RoomGameMode>('coop');
  const [discordMode, setDiscordMode] = useState<RoomGameMode>('coop');
  const [casual, setCasual] = useState(true);
  const [listed, setListed] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [roomChaseLead, setRoomChaseLead] = useState<ChaseLeadMeters>(30);
  const [aiLead, setAiLead] = useState<ChaseLeadMeters>(30);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('pressure');
  const [inviteRegion, setInviteRegion] = useState<ServerRegion | null>(invitation.region);

  const lastRoom = useRef(false);
  const lastSoundRoomId = useRef<string | null>(null);
  const lastMemberCount = useRef<number>(0);

  const go = (p: Page) => {
    soundEngine.playUiClick();
    setPage(p);
    clearError();
  };

  // Auto-fade subtle corner notice on silent CN->CF fallback after 3.5s (NEVER a red blocking box)
  useEffect(() => {
    if (!weakNotice) {
      setWeakVisible(false);
      setWeakFading(false);
      return;
    }
    setWeakVisible(true);
    setWeakFading(false);
    const fadeTimer = window.setTimeout(() => setWeakFading(true), 3100);
    const clearTimer = window.setTimeout(() => {
      setWeakVisible(false);
      setWeakFading(false);
      clearWeakNotice();
    }, 3500);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(clearTimer);
    };
  }, [weakNotice, weakNoticeNonce]);

  // Sync cloud account nickname or Discord nickname into multiplayer name box automatically
  useEffect(() => {
    if (user?.nickname) {
      setName(user.nickname);
    } else if (discordState.active && discordState.nickname) {
      setName((prev) => prev || discordState.nickname);
    }
  }, [user?.nickname, discordState.active, discordState.nickname]);

  // Play match-found chime when joining/creating a room or when a teammate enters
  useEffect(() => {
    if (s) {
      lastRoom.current = true;
      if (s.roomId !== lastSoundRoomId.current) {
        lastSoundRoomId.current = s.roomId;
        lastMemberCount.current = s.members.length;
        soundEngine.playMatchFound();
      } else if (s.members.length > lastMemberCount.current) {
        lastMemberCount.current = s.members.length;
        soundEngine.playMatchFound();
      } else {
        lastMemberCount.current = s.members.length;
      }
    } else {
      lastSoundRoomId.current = null;
      lastMemberCount.current = 0;
      if (lastRoom.current) {
        lastRoom.current = false;
        setPage(discordState.active ? 'home' : 'online');
      }
    }
  }, [s, discordState.active]);

  const busy = status === 'joining' || status === 'reconnecting';
  const home = page === 'home' && !s;
  const back = () => {
    soundEngine.playUiClick();
    if (s || busy) leaveRoom();
    else if (['create', 'join', 'browse'].includes(page)) {
      clearRoomInviteFromUrl();
      go('online');
    } else go('home');
  };

  // Hardware Android Back button navigates up through menus cleanly
  useEffect(() => {
    return registerBackButtonHandler(() => {
      if (home && !busy && !s) return false;
      back();
      return true;
    });
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !home && !s) back();
      if (e.target instanceof HTMLInputElement || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const items = Array.from(
        document.querySelectorAll<HTMLButtonElement>('.start-menu .choice:not(:disabled)')
      );
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
      e.preventDefault();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const effectiveName = (
    name ||
    user?.nickname ||
    (discordState.active ? discordState.nickname : '') ||
    (capabilities.instantGuestEntry ? (locale.startsWith('zh') ? '云端旅人' : 'SkyClimber') : '')
  ).trim();
  const avatarMeta = user ? AVATAR_PRESETS.find((a) => a.id === user.avatar_id) ?? AVATAR_PRESETS[1] : null;
  const nativeApp = isNativeApp();
  const showRouteSelector = capabilities.wsProxyMode !== 'same-origin';
  const isTapTap = capabilities.platform === 'taptap';

  const option = (label: string, action: () => void, note?: string, testId?: string) => (
    <button className="choice" data-testid={testId} onClick={action}>
      <span>{label}</span>
      {note && <small>{note}</small>}
      <i>›</i>
    </button>
  );

  const join = (id: string, explicit?: ServerRegion, password?: string) =>
    joinRoom(effectiveName, id, explicit, password);

  const nickname = (
    <label className="entry">
      {t('menu.nickname')}
      <input
        value={name}
        maxLength={16}
        data-testid="menu-nickname-input"
        placeholder={t('menu.nicknamePlaceholder')}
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

  const openComplianceLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string, section: LegalSection) => {
    soundEngine.playUiClick();
    if (!capabilities.allowExternalLinks) {
      e.preventDefault();
      onOpenLegal?.(section);
      return;
    }
    if (getPlatform() === 'android') {
      e.preventDefault();
      void openExternalUrl(`https://play.wzdong.xyz${path}`);
    }
  };

  const handleDiscordVoiceJoin = () => {
    if (!discordState.roomId) return;
    soundEngine.playUiClick();
    joinOrCreateRoom(effectiveName || discordState.nickname || 'Discord旅人', discordState.roomId, {
      region: 'cf',
      mode: discordMode,
      casual: true,
      isPublic: false,
      roomName: 'Discord Voice Room',
    });
  };

  const altRegionLabel = otherRegion(region) === 'cn' ? t('menu.cnServer') : t('menu.cfServer');

  return (
    <main className={'start-menu ' + (home ? 'main-title' : 'submenu')}>
      {/* Top commercial utility bar: Account, Leaderboard, Settings, Language */}
      <header className="menu-topbar" data-testid="menu-topbar">
        <div className="menu-account-bar" data-testid="menu-account-bar">
          {user ? (
            <>
              <button
                type="button"
                className="account-chip"
                data-testid="menu-account-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  onOpenAccount?.('profile');
                }}
              >
                <span
                  className="account-avatar-dot"
                  style={{
                    backgroundColor: user.cape_color || avatarMeta?.defaultCape || '#d4a853',
                  }}
                >
                  {avatarMeta?.symbol ?? '行'}
                </span>
                <span className="account-chip-name">{user.nickname}</span>
                {isGuest && (
                  <span className="account-guest-tag" data-testid="menu-guest-badge">
                    {t('auth.guestBadge')}
                  </span>
                )}
              </button>
              {isGuest && (
                <button
                  type="button"
                  className="account-upgrade-pill"
                  data-testid="menu-upgrade-guest-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    onOpenAccount?.('upgrade');
                  }}
                >
                  {t('auth.upgradeGuest')}
                </button>
              )}
            </>
          ) : isTapTap ? (
            <button
              type="button"
              className="topbar-pill"
              data-testid="menu-account-btn"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenAccount?.('login');
              }}
            >
              游客试玩就绪 · 免费畅玩
            </button>
          ) : (
            <button
              type="button"
              className="topbar-pill"
              data-testid="menu-account-btn"
              onClick={() => {
                soundEngine.playUiClick();
                onOpenAccount?.('login');
              }}
            >
              {t('auth.login')} / {t('auth.guestTrial')}
            </button>
          )}
        </div>

        <div className="menu-topbar-actions">
          <button
            type="button"
            className="topbar-pill"
            data-testid="menu-leaderboard-btn"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenLeaderboard?.('summit');
            }}
          >
            {t('menu.leaderboard')}
          </button>
          <button
            type="button"
            className="topbar-pill"
            data-testid="menu-settings-btn"
            onClick={() => go('settings')}
          >
            {t('menu.settings')}
          </button>
          <div className="lang-switcher" data-testid="menu-lang-switcher" role="group" aria-label={t('menu.language')}>
            {SUPPORTED_LOCALES.map((loc) => (
              <button
                key={loc}
                type="button"
                className={`lang-btn ${locale === loc ? 'active' : ''}`}
                data-testid={`lang-${loc}`}
                aria-pressed={locale === loc}
                onClick={() => {
                  soundEngine.playUiClick();
                  setLocale(loc);
                }}
              >
                {loc === 'zh-CN' ? '简' : loc === 'zh-TW' ? '繁' : loc === 'en' ? 'EN' : '日'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <section className="menu-panel">
        {!s && !home && !busy && (
          <button className="back" data-testid="menu-back-btn" onClick={back}>
            ‹　{t('common.back')}
          </button>
        )}
        {busy ? (
          <>
            <h2>{status === 'reconnecting' ? t('menu.reconnecting') : t('menu.connecting')}</h2>
            {statusDetail && <p className="status-detail">{statusDetail}</p>}
            <button className="quiet" onClick={back}>
              {copy.cancel}
            </button>
          </>
        ) : s ? (
          <Lobby s={s} noticeBanner={lobbyNotice} />
        ) : home ? (
          <>
            <h1>{t('menu.title')}</h1>
            <div className="menu-subtitle">{t('menu.subtitle')}</div>
            {discordState.active && discordState.roomId ? (
              <div className="discord-voice-card" data-testid="discord-quick-join-card">
                <div className="discord-voice-head">
                  <span className="discord-voice-badge">DISCORD ACTIVITY</span>
                  <strong data-testid="discord-derived-room">{discordState.roomId.toUpperCase()}</strong>
                </div>
                <div className="discord-voice-meta">
                  {locale.startsWith('zh')
                    ? `同语音频道好友自动进同一房间 · 当前昵称：${effectiveName || discordState.nickname}`
                    : `Auto-match with voice channel friends · Nickname: ${effectiveName || discordState.nickname}`}
                </div>
                <div className="toggle discord-mode-toggle">
                  <button
                    type="button"
                    data-testid="discord-mode-coop"
                    aria-pressed={discordMode === 'coop'}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setDiscordMode('coop');
                    }}
                  >
                    {t('menu.modeCoop')}
                  </button>
                  <button
                    type="button"
                    data-testid="discord-mode-chase"
                    aria-pressed={discordMode === 'chase'}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setDiscordMode('chase');
                    }}
                  >
                    {t('menu.modeChase')}
                  </button>
                </div>
                <button
                  type="button"
                  className="primary discord-join-cta"
                  data-testid="discord-quick-join-btn"
                  onClick={handleDiscordVoiceJoin}
                >
                  {locale.startsWith('zh') ? '一键加入语音频道房间' : 'Join Voice Channel Room'}
                </button>
              </div>
            ) : capabilities.instantGuestEntry ? (
              <button
                type="button"
                className="primary instant-play-cta"
                data-testid="menu-instant-play-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  start('solo');
                }}
              >
                {locale.startsWith('zh')
                  ? '▶ 立即开始单人攀登（免登录试玩）'
                  : locale === 'ja'
                    ? '▶ 今すぐソロで遊ぶ（ゲスト即プレイ）'
                    : '▶ Play Now (Instant Guest)'}
              </button>
            ) : null}
            {option(t('menu.multiplayer'), () => go('online'), t('menu.multiplayerDesc'), 'menu-online')}
            <button
              className="choice"
              data-testid="menu-ai-chase"
              onClick={() => go('ai_chase')}
            >
              <span>{t('menu.aiChase')}</span>
              <small>{t('menu.aiChaseDesc')}</small>
              <i>›</i>
            </button>
            {option(t('menu.singleplayer'), () => go('offline'), t('menu.singleplayerDesc'), 'menu-offline')}
            {option(
              t('menu.localCoop'),
              () => {
                soundEngine.playUiClick();
                start('local');
              },
              t('menu.localCoopDesc'),
              'menu-local'
            )}
            {option(t('menu.controlsGuide'), () => go('help'), undefined, 'menu-help')}
            {nativeApp && (
              <button
                type="button"
                className="choice quit-choice"
                data-testid="menu-quit-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  void quitApp();
                }}
              >
                <span>{t('menu.quitGame')}</span>
                <i>×</i>
              </button>
            )}
            <footer className="menu-compliance-footer" data-testid="menu-compliance-footer">
              {capabilities.allowExternalLinks ? (
                <>
                  <a
                    href="/privacy/"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="footer-privacy"
                    onClick={(e) => openComplianceLink(e, '/privacy/', 'privacy')}
                  >
                    {t('compliance.privacy')}
                  </a>
                  <span>·</span>
                  <a
                    href="/terms/"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="footer-terms"
                    onClick={(e) => openComplianceLink(e, '/terms/', 'terms')}
                  >
                    {t('compliance.terms')}
                  </a>
                  <span>·</span>
                  <a
                    href="/account-deletion/"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="footer-account-deletion"
                    onClick={(e) => openComplianceLink(e, '/account-deletion/', 'account-deletion')}
                  >
                    {t('compliance.accountDeletion')}
                  </a>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="legal-link-btn"
                    data-testid="footer-privacy"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onOpenLegal?.('privacy');
                    }}
                  >
                    {t('compliance.privacy')}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    className="legal-link-btn"
                    data-testid="footer-terms"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onOpenLegal?.('terms');
                    }}
                  >
                    {t('compliance.terms')}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    className="legal-link-btn"
                    data-testid="footer-account-deletion"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onOpenLegal?.('account-deletion');
                    }}
                  >
                    {t('compliance.accountDeletion')}
                  </button>
                </>
              )}
            </footer>
          </>
        ) : page === 'offline' ? (
          <>
            <h2>{t('menu.singleplayer')}</h2>
            {option(t('menu.aiChase'), () => go('ai_chase'), t('menu.aiChaseDesc'), 'offline-ai-chase')}
            {option(
              t('menu.soloClimb'),
              () => {
                soundEngine.playUiClick();
                start('solo');
              },
              t('menu.soloClimbDesc'),
              'start-solo'
            )}
            {option(
              t('menu.aiPartner'),
              () => {
                soundEngine.playUiClick();
                start('ai');
              },
              t('menu.aiPartnerDesc'),
              'start-ai-coop'
            )}
          </>
        ) : page === 'ai_chase' ? (
          <>
            <h2>{t('menu.aiChase')}</h2>
            <p>{copy.aiChaseDesc}</p>
            <div className="rules">
              <div>
                <span>{t('menu.chaseLead')}</span>
                <div className="toggle toggle-3">
                  {([20, 30, 40] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      data-testid={`ai-lead-${m}`}
                      aria-pressed={aiLead === m}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setAiLead(m);
                      }}
                    >
                      {m}m
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span>{t('menu.aiDifficulty')}</span>
                <div className="toggle toggle-3">
                  {(['standard', 'pressure', 'hunter'] as const).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      data-testid={`ai-diff-${diff}`}
                      aria-pressed={aiDifficulty === diff}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setAiDifficulty(diff);
                      }}
                    >
                      {diff === 'standard'
                        ? t('menu.aiDiffStandard')
                        : diff === 'pressure'
                          ? t('menu.aiDiffPressure')
                          : t('menu.aiDiffHunter')}
                    </button>
                  ))}
                </div>
              </div>
              <small>
                {copy.aiDiffNote[aiDifficulty]} · {copy.aiCountdownNote}
              </small>
            </div>
            <button
              className="primary"
              data-testid="start-ai-chase"
              onClick={() => {
                soundEngine.playUiClick();
                start('ai_chase', { leadMeters: aiLead, difficulty: aiDifficulty });
              }}
            >
              {t('menu.startAiChase')}
            </button>
          </>
        ) : page === 'online' ? (
          <>
            <h2>{t('menu.multiplayer')}</h2>
            {nickname}
            {showRouteSelector && <RouteSelector region={region} onChange={setRegion} />}
            {discordState.active && discordState.roomId && (
              <button
                type="button"
                className="primary discord-join-cta"
                data-testid="online-discord-quick-join-btn"
                onClick={handleDiscordVoiceJoin}
              >
                {locale.startsWith('zh')
                  ? `一键加入语音频道房间 (${discordState.roomId.toUpperCase()})`
                  : `Join Voice Room (${discordState.roomId.toUpperCase()})`}
              </button>
            )}
            <button
              type="button"
              className="primary quickmatch-cta"
              data-testid="menu-quick-match-btn"
              onClick={() => {
                soundEngine.playUiClick();
                quickMatch(effectiveName, 'any', { region: showRouteSelector ? region : 'cf' });
              }}
            >
              ⚡ {t('menu.quickMatch')}
            </button>
            {option(t('menu.browsePublicRooms'), () => go('browse'), t('menu.quickMatchDesc'), 'menu-browse-rooms')}
            {option(t('menu.createRoom'), () => go('create'), undefined, 'menu-create-room')}
            {option(t('menu.joinRoom'), () => go('join'), undefined, 'menu-join-room')}
          </>
        ) : page === 'create' ? (
          <>
            <h2>{t('menu.createRoom')}</h2>
            <p>{roomMode === 'chase' ? copy.chaseSummary : copy.coopSummary}</p>
            {showRouteSelector && <RouteSelector region={region} onChange={setRegion} />}
            <label className="entry compact-entry">
              {copy.roomNameLabel}
              <input
                value={roomName}
                maxLength={28}
                data-testid="create-room-name-input"
                placeholder={copy.roomNamePlaceholder}
                onChange={(e) => setRoomName(e.target.value)}
              />
            </label>
            <label className="entry compact-entry">
              {copy.roomPasswordLabel}
              <input
                type="password"
                value={roomPassword}
                maxLength={24}
                autoComplete="new-password"
                data-testid="create-room-password-input"
                placeholder={copy.roomPasswordPlaceholder}
                onChange={(e) => setRoomPassword(e.target.value)}
              />
            </label>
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
              onClick={() => {
                soundEngine.playUiClick();
                createRoom(effectiveName, listed, casual, region, roomMode, roomChaseLead, {
                  roomName: roomName.trim() || undefined,
                  password: roomPassword.trim() || undefined,
                });
              }}
            >
              {roomMode === 'chase' ? t('menu.createChaseLobby') : t('menu.createLobby')}
            </button>
          </>
        ) : page === 'join' ? (
          <>
            <h2>{t('menu.joinRoom')}</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (/^[A-Z0-9]{6}$/.test(code)) {
                  soundEngine.playUiClick();
                  join(code, inviteRegion ?? undefined, joinPassword.trim() || undefined);
                }
              }}
            >
              {nickname}
              {showRouteSelector && (
                <RouteSelector
                  region={region}
                  onChange={(r) => {
                    setInviteRegion(r);
                    setRegion(r);
                  }}
                />
              )}
              <label className="entry">
                {t('menu.roomCode')}
                <input
                  autoComplete="off"
                  autoCapitalize="characters"
                  data-testid="join-room-code-input"
                  placeholder={t('menu.roomCodePlaceholder')}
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
              <label className="entry compact-entry">
                {copy.roomPasswordLabel}
                <input
                  type="password"
                  value={joinPassword}
                  maxLength={24}
                  data-testid="join-room-password-input"
                  placeholder={copy.joinPasswordPlaceholder}
                  onChange={(e) => setJoinPassword(e.target.value)}
                />
              </label>
              <button
                className="primary"
                data-testid="join-room-submit"
                disabled={!/^[A-Z0-9]{6}$/.test(code)}
              >
                {t('menu.joinRoom')}
              </button>
            </form>
          </>
        ) : page === 'browse' ? (
          <>
            {showRouteSelector && <RouteSelector region={region} onChange={setRegion} />}
            <PublicLobbyBrowser
              playerName={effectiveName}
              region={showRouteSelector ? region : 'cf'}
              onJoined={() => soundEngine.playUiClick()}
              t={modalT}
            />
            <button
              className="primary"
              data-testid="browse-create-public-btn"
              onClick={() => {
                setListed(true);
                go('create');
              }}
            >
              {t('menu.createPublicRoom')}
            </button>
          </>
        ) : page === 'settings' ? (
          <MenuSettingsPanel />
        ) : (
          <>
            <h2>{t('menu.controlsGuide')}</h2>
            <p>{copy.helpLead}</p>
            <dl>
              {copy.helpItems.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p>{copy.helpOnlineNote}</p>
          </>
        )}
        {error && (
          <div className="error-box" role="alert">
            <div>{error}</div>
            {errorCanSwitch && !s && (
              <button
                type="button"
                className="retry-switch"
                onClick={() => {
                  soundEngine.playUiClick();
                  switchRegionAndRetry();
                }}
              >
                {t('menu.switchServerRetry', { region: altRegionLabel })}
              </button>
            )}
          </div>
        )}
      </section>
      <TapTapHealthNotice variant="menu" />
      {weakVisible && weakNotice && (
        <div
          className={`weak-fallback-notice ${weakFading ? 'is-fading' : ''}`}
          data-testid="weak-fallback-notice"
          role="status"
          aria-live="polite"
        >
          <span className="weak-fallback-dot" />
          <span>{weakNotice.includes('CN') ? tNetwork(locale, 'net.silentFallbackNotice') : weakNotice}</span>
        </div>
      )}
    </main>
  );
}

function ResetVote({ s }: { s: OnlineSession }) {
  const { locale } = useI18n();
  const copy = MENU_COPY[locale];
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
  const proposer = s.members.find((m) => m.slot === vote.slots[0])?.name ?? '';
  const remaining = Math.max(0, Math.ceil(vote.untilMs / 1000 - time));
  return (
    <div className="reset-vote">
      <span>
        {copy.resetVoteBanner
          .replace('{name}', proposer)
          .replace('{count}', String(vote.slots.length))
          .replace('{total}', String(s.members.length))
          .replace('{sec}', String(remaining))}
      </span>
      <button disabled={already} onClick={() => sendAction({ type: 'reset' })}>
        {already ? copy.resetAgreed : copy.resetAgree}
      </button>
      <button onClick={() => sendAction({ type: 'rejectReset' })}>{copy.resetCancel}</button>
    </div>
  );
}

export function MatchOverlay() {
  const { locale, t } = useI18n();
  const copy = MENU_COPY[locale];
  const { session: s, status, error } = useSyncExternalStore(watchSession, getMenu);
  const done = s?.phase === 'finished';
  const lost = s?.members.filter((m) => !m.online) ?? [];
  const waiting = s?.members.filter((m) => !m.loaded) ?? [];
  const show =
    !!s &&
    (done || status === 'reconnecting' || lost.length > 0 || waiting.length > 0 || s.phase === 'loading');

  useEffect(() => {
    if (show) safeExitPointerLock();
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
    cr?.catcherSlot !== undefined
      ? s.members.find((m) => m.slot === cr.catcherSlot)?.name ?? `#${cr.catcherSlot + 1}`
      : '';
  const runnerName = cr ? s.members.find((m) => m.slot === cr.runnerSlot)?.name ?? `#${cr.runnerSlot + 1}` : '';

  const elapsedMin = Math.floor((cr ? cr.elapsedMs : s.elapsedMs) / 60000);
  const elapsedSec = Math.floor((cr ? cr.elapsedMs : s.elapsedMs) / 1000) % 60;

  return (
    <div className="start-menu match-overlay" data-testid="match-overlay">
      <section className="menu-panel">
        <h2>
          {done
            ? isOnlineChase && cr
              ? cr.winner === 'chasers'
                ? copy.matchChasersWin
                : cr.reason === 'summit'
                  ? copy.matchRunnerSummit
                  : copy.matchRunnerSurvived
              : copy.matchTeamSummit
            : status === 'reconnecting'
              ? t('menu.reconnecting')
              : lost.length
                ? copy.matchWaitingReconnect
                : copy.matchGathering}
        </h2>
        {done ? (
          isOnlineChase && cr ? (
            <p data-testid="chase-result-summary">
              {(cr.winner === 'chasers' ? copy.matchCaughtSummary : copy.matchEscapedSummary)
                .replace('{catcher}', catcherName)
                .replace('{runner}', runnerName)
                .replace('{min}', String(elapsedMin))
                .replace('{sec}', String(elapsedSec))
                .replace('{alt}', cr.runnerAltitude.toFixed(1))}
            </p>
          ) : (
            <p>
              {copy.matchTeamSummitSummary
                .replace('{count}', String(s.members.length))
                .replace('{min}', String(elapsedMin))
                .replace('{sec}', String(elapsedSec))}
            </p>
          )
        ) : lost.length || status === 'reconnecting' ? (
          <p>{copy.matchReconnectNote}</p>
        ) : (
          <p>{copy.matchGatheringNote}</p>
        )}
        {s.members.map((m) => (
          <div key={m.slot} className="member">
            <i>0{m.slot + 1}</i>
            <b>{m.name}</b>
            {isOnlineChase && (
              <span className={`role-pill ${m.slot === (s.runnerSlot ?? 0) ? 'role-runner' : 'role-chaser'}`}>
                {m.slot === (s.runnerSlot ?? 0) ? t('hud.chaseRoleRunner') : t('hud.chaseRoleChaser')}
              </span>
            )}
            <small>
              {done
                ? isOnlineChase
                  ? m.slot === (s.runnerSlot ?? 0)
                    ? cr?.winner === 'runner'
                      ? copy.statusRunnerWin
                      : copy.statusCaught
                    : cr?.winner === 'chasers'
                      ? copy.statusChaserWin
                      : copy.statusChaserLose
                  : copy.statusSummit
                : !m.online
                  ? copy.statusOffline
                  : m.loaded
                    ? copy.statusLoaded
                    : copy.statusLoading}
            </small>
          </div>
        ))}
        {host && done && isOnlineChase && (
          <button
            className="primary"
            data-testid="chase-swap-rematch"
            disabled={status !== 'connected'}
            onClick={() => {
              soundEngine.playUiClick();
              sendAction({ type: 'swapAndRematch' });
            }}
          >
            {t('result.swapRematch')}
          </button>
        )}
        {host && (
          <button
            className={done && isOnlineChase ? 'quiet' : 'primary'}
            disabled={status !== 'connected'}
            onClick={() => {
              soundEngine.playUiClick();
              sendAction({ type: 'lobby' });
            }}
          >
            {copy.matchBackLobby}
          </button>
        )}
        {!host && done && <p>{copy.matchWaitHost}</p>}
        <button
          className="quiet"
          onClick={() => {
            soundEngine.playUiClick();
            if (done || window.confirm(copy.matchLeaveConfirm)) leaveRoom();
          }}
        >
          {copy.matchLeaveRoom}
        </button>
      </section>
    </div>
  );
}
