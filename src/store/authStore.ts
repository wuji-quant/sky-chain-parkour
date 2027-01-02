import { create } from 'zustand';
import {
  addBlock,
  addFriend,
  clearStoredTokens,
  confirmPasswordReset,
  createGuestAccount,
  deleteAccountPermanent,
  fetchBlocks,
  fetchFriends,
  fetchLeaderboardApi,
  fetchProfile,
  getStoredTokens,
  loginAccount,
  logoutAccount,
  refreshSession,
  registerAccount,
  removeBlock,
  removeFriend,
  requestPasswordReset,
  submitReport,
  submitRunRecord,
  updateUserProfile,
  upgradeGuestAccount,
  type AvatarPresetId,
  type BlockEntry,
  type FriendProfile,
  type LeaderboardBoard,
  type LeaderboardResponse,
  type LeaderboardScope,
  type ReportCategory,
  type RunSubmission,
  type UserProfile,
} from '../network/authClient';
import { isUserBlocked } from '../network/moderation';

function syncNicknameToStorage(nickname: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (nickname) localStorage.setItem('skychain-name', nickname);
  } catch {
    // ignore storage errors
  }
}

function extractBlockLists(blocks: BlockEntry[]): { ids: string[]; nicknames: string[] } {
  const ids: string[] = [];
  const nicknames: string[] = [];
  for (const b of blocks) {
    if (b.blocked_user_id) ids.push(b.blocked_user_id);
    if (b.blocked_nickname) nicknames.push(b.blocked_nickname);
  }
  return { ids, nicknames };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return '操作失败，请稍后重试。';
}

export interface AuthStoreState {
  user: UserProfile | null;
  isGuest: boolean;
  initialized: boolean;
  loading: boolean;
  error: string | null;
  blocks: BlockEntry[];
  blockedUserIds: string[];
  blockedNicknames: string[];
  friends: FriendProfile[];
  leaderboard: LeaderboardResponse | null;
  leaderboardLoading: boolean;

  clearError: () => void;
  initAuth: () => Promise<UserProfile | null>;
  login: (email: string, password: string) => Promise<UserProfile>;
  register: (
    email: string,
    password: string,
    nickname: string,
    avatarId?: AvatarPresetId,
    capeColor?: string
  ) => Promise<UserProfile>;
  loginAsGuest: (nickname?: string, avatarId?: AvatarPresetId) => Promise<UserProfile>;
  upgradeGuest: (email: string, password: string, nickname?: string) => Promise<UserProfile>;
  requestPasswordReset: (
    email: string,
    friendCode?: string
  ) => Promise<{ ok: boolean; message: string; resetCode?: string; requiresFriendCode?: boolean }>;
  resetPassword: (email: string, resetCode: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: (confirmText: string, password?: string) => Promise<void>;
  updateProfile: (patch: {
    nickname?: string;
    avatar_id?: AvatarPresetId;
    cape_color?: string;
  }) => Promise<UserProfile>;
  recordRun: (run: RunSubmission) => Promise<UserProfile | null>;
  blockUser: (target: { userId?: string; nickname?: string; reason?: string }) => Promise<void>;
  unblockUser: (targetIdOrNickname: string) => Promise<void>;
  reportUser: (payload: {
    targetUserId?: string;
    targetNickname?: string;
    roomId?: string;
    category: ReportCategory;
    details?: string;
  }) => Promise<string>;
  fetchLeaderboard: (
    board?: LeaderboardBoard,
    scope?: LeaderboardScope,
    limit?: number
  ) => Promise<LeaderboardResponse>;
  fetchFriends: () => Promise<FriendProfile[]>;
  addFriend: (query: string) => Promise<FriendProfile>;
  removeFriend: (friendId: string) => Promise<void>;
  isBlocked: (userId?: string | null, nickname?: string | null) => boolean;
}

export const useAuthStore = create<AuthStoreState>((set, get) => {
  async function hydrateSignedIn(user: UserProfile): Promise<UserProfile> {
    syncNicknameToStorage(user.nickname);
    set({ user, isGuest: user.is_guest, error: null });
    // Load blocks & friends in background so UI immediately reflects compliance state
    try {
      const [blocks, friendsData] = await Promise.all([fetchBlocks(), fetchFriends()]);
      const { ids, nicknames } = extractBlockLists(blocks);
      set({
        blocks,
        blockedUserIds: ids,
        blockedNicknames: nicknames,
        friends: friendsData.friends,
      });
    } catch {
      // Non-fatal; profile is already hydrated
    }
    return user;
  }

  return {
    user: null,
    isGuest: false,
    initialized: false,
    loading: false,
    error: null,
    blocks: [],
    blockedUserIds: [],
    blockedNicknames: [],
    friends: [],
    leaderboard: null,
    leaderboardLoading: false,

    clearError: () => set({ error: null }),

    initAuth: async () => {
      const tokens = getStoredTokens();
      if (!tokens) {
        set({ initialized: true, loading: false });
        return null;
      }
      set({ loading: true, error: null });
      try {
        let user: UserProfile | null = null;
        try {
          user = await fetchProfile();
        } catch {
          const refreshed = await refreshSession();
          user = refreshed?.user ?? null;
        }
        if (user) {
          await hydrateSignedIn(user);
          set({ initialized: true, loading: false });
          return user;
        }
        clearStoredTokens();
        set({
          user: null,
          isGuest: false,
          blocks: [],
          blockedUserIds: [],
          blockedNicknames: [],
          friends: [],
          initialized: true,
          loading: false,
        });
        return null;
      } catch {
        set({ initialized: true, loading: false });
        return null;
      }
    },

    login: async (email, password) => {
      set({ loading: true, error: null });
      try {
        const resp = await loginAccount(email, password);
        const user = await hydrateSignedIn(resp.user);
        set({ loading: false, initialized: true });
        return user;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    register: async (email, password, nickname, avatarId, capeColor) => {
      set({ loading: true, error: null });
      try {
        const resp = await registerAccount({
          email,
          password,
          nickname,
          ...(avatarId ? { avatar_id: avatarId } : {}),
          ...(capeColor ? { cape_color: capeColor } : {}),
        });
        const user = await hydrateSignedIn(resp.user);
        set({ loading: false, initialized: true });
        return user;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    loginAsGuest: async (nickname, avatarId) => {
      set({ loading: true, error: null });
      try {
        const resp = await createGuestAccount(nickname, avatarId);
        const user = await hydrateSignedIn(resp.user);
        set({ loading: false, initialized: true });
        return user;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    upgradeGuest: async (email, password, nickname) => {
      set({ loading: true, error: null });
      try {
        const resp = await upgradeGuestAccount({
          email,
          password,
          ...(nickname?.trim() ? { nickname: nickname.trim() } : {}),
        });
        const user = await hydrateSignedIn(resp.user);
        set({ loading: false });
        return user;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    requestPasswordReset: async (email, friendCode) => {
      set({ loading: true, error: null });
      try {
        const res = await requestPasswordReset(email, friendCode);
        set({ loading: false });
        return res;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    resetPassword: async (email, resetCode, newPassword) => {
      set({ loading: true, error: null });
      try {
        await confirmPasswordReset(email, resetCode, newPassword);
        set({ loading: false });
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    logout: async () => {
      set({ loading: true, error: null });
      await logoutAccount();
      set({
        user: null,
        isGuest: false,
        blocks: [],
        blockedUserIds: [],
        blockedNicknames: [],
        friends: [],
        loading: false,
      });
    },

    deleteAccount: async (confirmText, password) => {
      set({ loading: true, error: null });
      try {
        await deleteAccountPermanent(confirmText, password);
        set({
          user: null,
          isGuest: false,
          blocks: [],
          blockedUserIds: [],
          blockedNicknames: [],
          friends: [],
          leaderboard: null,
          loading: false,
        });
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    updateProfile: async (patch) => {
      set({ loading: true, error: null });
      try {
        const user = await updateUserProfile(patch);
        syncNicknameToStorage(user.nickname);
        set({ user, isGuest: user.is_guest, loading: false });
        return user;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    recordRun: async (run) => {
      if (!get().user) return null;
      try {
        const { user } = await submitRunRecord(run);
        set({ user, isGuest: user.is_guest });
        return user;
      } catch {
        // Offline or transient failure must never disrupt gameplay
        return null;
      }
    },

    blockUser: async (target) => {
      set({ error: null });
      try {
        const { blocks } = await addBlock(target);
        const { ids, nicknames } = extractBlockLists(blocks);
        set({ blocks, blockedUserIds: ids, blockedNicknames: nicknames });
      } catch (err) {
        const msg = errorMessage(err);
        set({ error: msg });
        throw err;
      }
    },

    unblockUser: async (targetIdOrNickname) => {
      set({ error: null });
      try {
        await removeBlock(targetIdOrNickname);
        const blocks = await fetchBlocks();
        const { ids, nicknames } = extractBlockLists(blocks);
        set({ blocks, blockedUserIds: ids, blockedNicknames: nicknames });
      } catch (err) {
        const msg = errorMessage(err);
        set({ error: msg });
        throw err;
      }
    },

    reportUser: async (payload) => {
      set({ error: null });
      try {
        const res = await submitReport(payload);
        return res.reportId;
      } catch (err) {
        const msg = errorMessage(err);
        set({ error: msg });
        throw err;
      }
    },

    fetchLeaderboard: async (board = 'summit', scope = 'global', limit = 50) => {
      set({ leaderboardLoading: true, error: null });
      try {
        const data = await fetchLeaderboardApi(board, scope, limit);
        set({ leaderboard: data, leaderboardLoading: false });
        return data;
      } catch (err) {
        const msg = errorMessage(err);
        set({ leaderboardLoading: false, error: msg });
        throw err;
      }
    },

    fetchFriends: async () => {
      try {
        const data = await fetchFriends();
        set({ friends: data.friends });
        return data.friends;
      } catch (err) {
        const msg = errorMessage(err);
        set({ error: msg });
        throw err;
      }
    },

    addFriend: async (query) => {
      set({ loading: true, error: null });
      try {
        const data = await addFriend(query);
        set({ friends: data.friends, loading: false });
        return data.friend;
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    removeFriend: async (friendId) => {
      set({ loading: true, error: null });
      try {
        await removeFriend(friendId);
        set((state) => ({
          friends: state.friends.filter((f) => f.user_id !== friendId),
          loading: false,
        }));
      } catch (err) {
        const msg = errorMessage(err);
        set({ loading: false, error: msg });
        throw err;
      }
    },

    isBlocked: (userId, nickname) => {
      const { blockedUserIds, blockedNicknames } = get();
      return isUserBlocked(blockedUserIds, blockedNicknames, userId, nickname);
    },
  };
});

export type {
  AvatarPresetId,
  BlockEntry,
  FriendProfile,
  LeaderboardBoard,
  LeaderboardResponse,
  LeaderboardScope,
  ReportCategory,
  RunSubmission,
  UserProfile,
};
