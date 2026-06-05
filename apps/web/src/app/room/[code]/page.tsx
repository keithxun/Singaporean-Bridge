'use client';

import { useEffect, useState, Fragment } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { getName, getPlayerId, setName } from '@/lib/identity';
import { getSocket } from '@/lib/socket';
import { CardView } from '@/components/Card';
import { Opponents } from '@/components/Opponents';
import { MyPlayerCard } from '@/components/MyPlayerCard';
import { BiddingPanel } from '@/components/BiddingPanel';
import { CallPartnerPanel } from '@/components/CallPartnerPanel';
import { Chat } from '@/components/Chat';
import { ContractInfo } from '@/components/ContractInfo';
import type { Bid, Card, ChatMessage, DealResult, PlayerView, RoomSnapshot, SeatIndex } from '@sgb/shared';
import { isLegalPlay } from '@sgb/shared';

const TRUMP_LABEL: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠', NT: 'NT' };

interface AckResponse {
  ok: boolean;
  error?: string;
  snapshot?: RoomSnapshot;
}

interface GameAction {
  type: 'bid' | 'callPartner' | 'play';
  bid?: Bid | 'pass';
  card?: Card;
}

const SUIT_ORDER = ['S', 'H', 'D', 'C'] as const;
const RANK_ORDER = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

function sortCards(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => {
    const suitDiff = SUIT_ORDER.indexOf(a.suit as any) - SUIT_ORDER.indexOf(b.suit as any);
    if (suitDiff !== 0) return suitDiff;
    return RANK_ORDER.indexOf(a.rank as any) - RANK_ORDER.indexOf(b.rank as any);
  });
}

export default function RoomPage() {
  const params = useParams<{ code: string }>();
  const searchParams = useSearchParams();
  const code = params.code.toUpperCase();
  const isQuickStart = searchParams.get('quickstart') === 'true';
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState('');
  const [namePrompt, setNamePrompt] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [copied, setCopied] = useState(false);
  const [botsAdded, setBotsAdded] = useState(false);
  const [isConnected, setIsConnected] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [disconnectedPlayers, setDisconnectedPlayers] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!error) return;
    const timeout = setTimeout(() => setError(null), 2000);
    return () => clearTimeout(timeout);
  }, [error]);

  // Handle quickstart: auto-add bots and start game
  useEffect(() => {
    if (!isQuickStart || !snapshot || botsAdded || snapshot.view) return;

    const userSeat = snapshot.players.find((p) => p.playerId === getPlayerId())?.seat;
    if (userSeat === undefined) {
      // User not yet seated, seat them in slot 0
      getSocket().emit('seat:take', { seat: 0 }, (resp: AckResponse) => {
        if (resp?.ok) {
          // Now add 3 bots to other seats
          setTimeout(() => {
            getSocket().emit('bot:add', { seat: 1, difficulty: 'smart' }, (r: AckResponse) => {
              getSocket().emit('bot:add', { seat: 2, difficulty: 'smart' }, (r: AckResponse) => {
                getSocket().emit('bot:add', { seat: 3, difficulty: 'smart' }, (r: AckResponse) => {
                  // Start game after all bots added
                  setTimeout(() => {
                    getSocket().emit('game:start', {}, (r: AckResponse) => {});
                  }, 500);
                });
              });
            });
          }, 500);
        }
      });
      setBotsAdded(true);
    }
  }, [isQuickStart, snapshot, botsAdded]);

  useEffect(() => {
    setShareUrl(typeof window !== 'undefined' ? window.location.href : '');
    const name = getName();

    if (!name) {
      setNeedsName(true);
      return;
    }

    const s = getSocket();
    const playerId = getPlayerId();

    function onState(snap: RoomSnapshot) {
      const prevMessageCount = snapshot?.messages.length ?? 0;
      const newMessageCount = snap.messages.length;

      // Increment unread count if new messages arrived
      if (newMessageCount > prevMessageCount) {
        setUnreadCount((prev) => prev + (newMessageCount - prevMessageCount));
      }

      // Track disconnected players
      const disconnected = new Set<string>();
      for (const player of snap.players) {
        if (!player.connected) {
          disconnected.add(player.playerId);
        }
      }
      setDisconnectedPlayers(disconnected);

      setSnapshot(snap);
    }

    function joinRoomWithRetry() {
      s.emit('room:join', { code, playerId, name }, (resp: AckResponse) => {
        if (!resp.ok) setError(resp.error || 'error');
        else if (resp.snapshot) {
          setSnapshot(resp.snapshot);
          setNeedsName(false);
        }
      });
    }

    function onConnect() {
      setIsConnected(true);
      joinRoomWithRetry();
    }

    function onDisconnect() {
      setIsConnected(false);
    }

    s.on('room:state', onState);
    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);

    // Set initial connection state
    setIsConnected(s.connected);

    // Initial join
    joinRoomWithRetry();

    return () => {
      s.off('room:state', onState);
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
    };
  }, [code]);

  function emitAck(event: string, payload: unknown) {
    if (!isConnected) {
      setError('Reconnecting... please wait');
      return;
    }
    getSocket().emit(event, payload, (resp: AckResponse) => {
      if (!resp?.ok) setError(resp?.error ?? 'error');
      else setError(null);
    });
  }

  function handleNameSubmit() {
    if (!namePrompt.trim()) {
      setError('enter a name');
      return;
    }
    setName(namePrompt.trim());
    setNeedsName(false);
    // Trigger re-join with new name
    const s = getSocket();
    const playerId = getPlayerId();
    function onState(snap: RoomSnapshot) {
      setSnapshot(snap);
    }
    s.on('room:state', onState);
    s.emit('room:join', { code, playerId, name: namePrompt.trim() }, (resp: AckResponse) => {
      if (!resp.ok) setError(resp.error || 'error');
      else if (resp.snapshot) setSnapshot(resp.snapshot);
    });
  }

  // Name prompt modal
  if (needsName) {
    return (
      <div className="min-h-screen bg-felt flex flex-col items-center justify-center gap-4 p-4">
        <div className="bg-felt border-2 border-wood-dark rounded-2xl p-8 w-full max-w-md space-y-4">
          <h1 className="text-2xl font-bold text-panel">Join Room {code}</h1>
          <p className="text-panel/70 text-sm">Enter your name to join</p>
          <input
            className="w-full bg-panel border-2 border-wood-dark rounded px-3 py-2 text-ink placeholder-ink/40"
            value={namePrompt}
            onChange={(e) => setNamePrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleNameSubmit()}
            placeholder="Your name"
            autoFocus
          />
          <button
            onClick={handleNameSubmit}
            className="w-full bg-wood-light hover:bg-wood text-ink font-semibold rounded py-2 border-2 border-wood-dark transition"
          >
            Join
          </button>
          {error && <p className="text-red-300 text-sm text-center">{error}</p>}
        </div>
      </div>
    );
  }

  if (!snapshot)
    return (
      <div className="min-h-screen bg-felt flex flex-col items-center justify-center gap-4">
        <div className="w-12 h-12 border-4 border-wood-light border-t-gold rounded-full animate-spin"></div>
        <div className="text-panel font-semibold">Connecting to room {code}…</div>
      </div>
    );

  const mySeat = snapshot.players.find((p) => p.playerId === getPlayerId())?.seat;
  const seatedCount = new Set(snapshot.players.map((p) => p.seat).filter((s) => s !== undefined)).size;
  const names: Record<number, string> = {};
  for (const p of snapshot.players) if (p.seat !== undefined) names[p.seat] = p.name;

  const view = snapshot.view;

  return (
    <main className={`h-screen overflow-hidden flex flex-col bg-felt ${!view ? 'p-0' : 'p-0'}`}>
      {/* Connection Status */}
      {!isConnected && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-amber-500 text-white px-4 py-3 rounded-lg shadow-lg text-sm font-semibold z-50 max-w-md text-center flex items-center gap-2 justify-center">
          <div className="w-2 h-2 bg-white rounded-full animate-pulse"></div>
          Reconnecting…
        </div>
      )}

      {/* Error Toast */}
      {error && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-red-500 text-white px-4 py-3 rounded-lg shadow-lg text-sm font-semibold animate-fade-in-out z-50 max-w-md text-center">
          ⚠️ {error}
        </div>
      )}

      {/* Header - only during lobby */}
      {!view && (
        <header className="bg-felt border-b-2 border-wood-dark flex flex-col md:flex-row md:items-center md:justify-between gap-2 px-4 py-3 mb-2">
          <h1 className="text-2xl md:text-xl font-bold text-panel">
            Room <span className="tracking-widest">{code}</span>
          </h1>
          <div className="flex gap-2 self-start md:self-auto">
            <button
              onClick={() => {
                navigator.clipboard.writeText(shareUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="text-xs bg-wood-light hover:bg-wood text-ink px-3 py-2 rounded transition border-2 border-wood-dark font-semibold"
            >
              {copied ? '✓ Copied' : 'Copy invite link'}
            </button>
          </div>
        </header>
      )}


      {!view ? (
        <div className="bg-felt flex-1 flex items-center justify-center">
          <Lobby
            mySeat={mySeat}
            players={snapshot.players}
            onSeat={(seat) => emitAck('seat:take', { seat })}
            onStart={() => emitAck('game:start', {})}
            canStart={seatedCount === 4}
            setError={setError}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-hidden">
          <GameUI
            view={view}
            names={names}
            messages={snapshot.messages}
            onAction={(action) => emitAck('action', action)}
            onNextDeal={() => emitAck('game:nextDeal', {})}
            onSendMessage={(text) => emitAck('chat:send', { text })}
            unreadCount={unreadCount}
            onChatOpen={() => setUnreadCount(0)}
            disconnectedPlayers={disconnectedPlayers}
          />
        </div>
      )}
    </main>
  );
}

function Lobby({
  mySeat,
  players,
  onSeat,
  onStart,
  canStart,
  setError,
}: {
  mySeat: SeatIndex | undefined;
  players: RoomSnapshot['players'];
  onSeat: (s: SeatIndex) => void;
  onStart: () => void;
  canStart: boolean;
  setError: (msg: string | null) => void;
}) {
  function handleAddBot(seat: SeatIndex) {
    getSocket().emit('bot:add', { seat, difficulty: 'smart' }, (resp: any) => {
      if (!resp?.ok) setError(resp?.error ?? 'error adding bot');
    });
  }

  function handleRemoveBot(playerId: string) {
    getSocket().emit('bot:remove', { playerId }, (resp: any) => {
      if (!resp?.ok) setError(resp?.error ?? 'error removing bot');
    });
  }

  return (
    <div className="space-y-4 md:space-y-6 text-center w-full max-w-2xl mx-auto px-4">
      <p className="text-panel text-sm md:text-base">Pick a seat. All 4 seats must be filled to start.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 w-full">
        {[0, 1, 2, 3].map((s) => {
          const taken = players.find((p) => p.seat === s);
          const mine = mySeat === s;
          const isBot = taken?.name.startsWith('Bot');
          const isEmpty = !taken;
          return (
            <div key={s} className="space-y-1">
              <button
                disabled={!!taken && !mine}
                onClick={() => onSeat(s as SeatIndex)}
                className={`w-full p-2 md:p-3 rounded border-2 transition text-xs md:text-sm ${
                  mine ? 'bg-gold text-ink border-wood-dark' : taken ? 'bg-wood text-panel border-wood-dark' : 'bg-wood-light text-ink hover:bg-wood border-wood-dark'
                }`}
              >
                <div className="font-semibold">Seat {s}</div>
                <div className="text-xs opacity-80 truncate">{taken?.name ?? 'empty'}</div>
              </button>
              {isEmpty && !mine && (
                <button
                  onClick={() => handleAddBot(s as SeatIndex)}
                  className="w-full text-xs bg-panel hover:bg-wood-light text-ink rounded px-2 py-1 border border-wood-dark transition"
                >
                  + Bot
                </button>
              )}
              {taken && isBot && !mine && (
                <button
                  onClick={() => handleRemoveBot(taken.playerId)}
                  className="w-full text-xs bg-red-300 hover:bg-red-400 text-ink rounded px-2 py-1 border border-red-600 transition font-semibold"
                >
                  ✕ Remove
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        disabled={!canStart}
        onClick={onStart}
        className="w-full bg-gold disabled:opacity-40 text-ink font-semibold rounded px-4 py-2 md:py-3 text-sm md:text-base border-2 border-wood-dark transition hover:bg-yellow-500"
      >
        Start game
      </button>
    </div>
  );
}

function GameUI({
  view,
  names,
  messages,
  onAction,
  onNextDeal,
  onSendMessage,
  unreadCount,
  onChatOpen,
  disconnectedPlayers,
}: {
  view: PlayerView;
  names: Record<number, string>;
  messages: ChatMessage[];
  onAction: (action: GameAction) => void;
  onNextDeal: () => void;
  onSendMessage: (text: string) => void;
  unreadCount: number;
  onChatOpen: () => void;
  disconnectedPlayers: Set<string>;
}) {
  const [showChat, setShowChat] = useState(false);
  const myName = names[view.seat] || `Seat ${view.seat}`;

  // Calculate tricks won for this player
  const tricksWon = view.tricks?.filter(t => t.cards.some(c => c.seat === view.seat &&
    (() => {
      const led = t.cards[0].card.suit;
      const trump = view.contract?.trump || 'NT';
      let winner = t.cards[0].seat;
      let winningCard = t.cards[0].card;
      for (let i = 1; i < t.cards.length; i++) {
        const card = t.cards[i].card;
        if ((trump !== 'NT' && card.suit === trump && winningCard.suit !== trump) ||
            (card.suit === winningCard.suit && RANK_ORDER.indexOf(card.rank as any) > RANK_ORDER.indexOf(winningCard.rank as any))) {
          winner = t.cards[i].seat;
          winningCard = card;
        }
      }
      return winner === view.seat;
    })()
  )).length || 0;

  return (
    <div className="flex flex-col h-screen bg-cream overflow-hidden gap-0">
      {/* Disconnect Notification */}
      {disconnectedPlayers.size > 0 && (
        <div className="bg-red-400 text-white px-4 py-2 text-sm font-semibold text-center">
          ⚠️ {disconnectedPlayers.size} player{disconnectedPlayers.size > 1 ? 's' : ''} disconnected
        </div>
      )}

      {/* Opponents Row */}
      <Opponents view={view} names={names} />

      {/* Play/Bidding Area - shows user's played card or bidding info */}
      <div className="flex-1 bg-felt flex-shrink-0 min-h-0 flex items-center justify-center">
        {view.phase === 'play' && (
          <div className="flex justify-center">
            {(() => {
              const myPlayedCard = view.currentTrick?.cards.find((c) => c.seat === view.seat);
              return myPlayedCard ? (
                <CardView card={myPlayedCard.card} disabled small />
              ) : null;
            })()}
          </div>
        )}
      </div>

      {/* Desktop: My Player Card + Action Panel Row */}
      <div className="hidden md:flex bg-wood-light border-t-2 border-wood-dark px-2 py-2 gap-2 flex-shrink-0 items-stretch">
        {/* Player Profile Card */}
        <div className="w-1/3 flex-shrink-0 min-w-0">
          <MyPlayerCard view={view} name={myName} score={view.scores[view.seat]} tricksWon={tricksWon} displayTrick={view.currentTrick && view.currentTrick.cards.length > 0 ? view.currentTrick : view.lastCompletedTrick} />
        </div>

        {/* Action Panel + Toggles */}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          {/* Chat Toggle */}
          <button
            onClick={() => {
              setShowChat(!showChat);
              if (!showChat) onChatOpen();
            }}
            className="relative text-xs font-semibold rounded px-2 py-1 bg-white text-ink border border-wood-dark hover:bg-gold hover:text-ink transition"
          >
            💬 Chat
            {unreadCount > 0 && (
              <span className="absolute -top-2 -right-2 bg-red-500 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {/* Action Panel */}
          <div className="flex-1 min-w-0 overflow-y-auto">
            {view.phase === 'bidding' && (
              <BiddingPanel view={view} onBid={(bid) => onAction({ type: 'bid', bid })} />
            )}
            {view.phase === 'callPartner' && (
              <CallPartnerPanel view={view} onCall={(card) => onAction({ type: 'callPartner', card })} />
            )}
            {view.phase === 'play' && (
              <ContractInfo view={view} names={names} />
            )}
          </div>
        </div>
      </div>

      {/* Mobile: Player Card */}
      <div className="md:hidden bg-wood-light border-t-2 border-wood-dark px-1 py-1 flex-shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 min-w-0">
            <MyPlayerCard view={view} name={myName} score={view.scores[view.seat]} tricksWon={tricksWon} displayTrick={view.currentTrick && view.currentTrick.cards.length > 0 ? view.currentTrick : view.lastCompletedTrick} />
          </div>
          <button
            onClick={() => {
              setShowChat(!showChat);
              if (!showChat) onChatOpen();
            }}
            className="relative text-lg rounded px-2 py-1 bg-white text-ink border border-wood-dark hover:bg-gold transition flex-shrink-0"
          >
            💬
            {unreadCount > 0 && (
              <span className="absolute -top-2 -right-2 bg-red-500 text-white text-xs font-bold rounded-full w-4 h-4 flex items-center justify-center text-[10px]">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Mobile: Action Panel below player card */}
      <div className="md:hidden bg-panel border-t-2 border-wood-dark px-2 py-2 flex-shrink-0 overflow-y-auto">
        {view.phase === 'bidding' && (
          <BiddingPanel view={view} onBid={(bid) => onAction({ type: 'bid', bid })} />
        )}
        {view.phase === 'callPartner' && (
          <CallPartnerPanel view={view} onCall={(card) => onAction({ type: 'callPartner', card })} />
        )}
        {view.phase === 'play' && (
          <ContractInfo view={view} names={names} />
        )}
      </div>

      {/* Hand Area */}
      {view.phase !== 'scored' && (
        <div className="bg-panel border-t border-wood-dark px-1 md:px-2 py-1 md:py-2 flex-shrink-0 min-h-0">
          <div className="flex gap-0.5 md:gap-1 justify-center h-full">
            {sortCards(view.myHand).map((c, i) => {
              const isMyTurn = view.phase === 'play' && view.turn === view.seat;
              const isLegal = isMyTurn && isLegalPlay(view.myHand, c, view.currentTrick, view.contract?.trump, view.trumpBroken);
              const isTrump = view.contract?.trump !== 'NT' && c.suit === view.contract?.trump;
              return (
                <div key={`${c.rank}${c.suit}${i}`} className={`w-[calc(100%/13)] flex justify-center ${isTrump ? 'ring-2 ring-red-500 rounded-sm' : ''}`}>
                  <CardView
                    card={c}
                    disabled={!isLegal}
                    small
                    onClick={isLegal ? () => onAction({ type: 'play', card: c }) : undefined}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scored Screen Overlay */}
      {view.phase === 'scored' && view.lastDealResult && (
        <ScoredScreen
          result={view.lastDealResult}
          contract={view.contract}
          names={names}
          scores={view.scores}
          onNextDeal={onNextDeal}
        />
      )}

      {/* Chat Modal */}
      {showChat && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-end overflow-hidden"
          onClick={() => setShowChat(false)}
        >
          <div
            className="bg-panel w-full rounded-t-2xl p-3 max-h-[60vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2">
              <Chat messages={messages} onSendMessage={onSendMessage} />
            </div>
            <button
              onClick={() => setShowChat(false)}
              className="w-full bg-wood-dark hover:bg-wood text-white font-semibold rounded py-2 text-sm transition"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const TRUMP_SYMBOL: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠', NT: 'NT' };
const TRUMP_COLOR: Record<string, string> = { C: 'text-gray-800', D: 'text-red-600', H: 'text-red-600', S: 'text-gray-800', NT: 'text-blue-700' };

function ScoredScreen({
  result,
  contract,
  names,
  scores,
  onNextDeal,
}: {
  result: DealResult;
  contract?: PlayerView['contract'];
  names: Record<number, string>;
  scores: [number, number, number, number];
  onNextDeal: () => void;
}) {
  const { madeBid, declarerTricks, tricksNeeded, scoreChange } = result;
  const declarer = contract?.declarer;
  const trump = contract?.trump;

  return (
    <div className="fixed inset-0 z-40 flex items-end md:items-center justify-center bg-black/60">
      <div className="bg-white w-full md:max-w-sm rounded-t-3xl md:rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className={`px-5 py-4 text-center ${madeBid ? 'bg-emerald-600' : 'bg-red-600'}`}>
          <div className="text-white text-2xl font-black tracking-wide">
            {madeBid ? '✓ CONTRACT MADE' : '✗ CONTRACT FAILED'}
          </div>
          {contract && (
            <div className="text-white/90 text-sm mt-1">
              <span className="font-bold">{contract.level}</span>
              <span className={`font-bold mx-0.5 ${trump && TRUMP_COLOR[trump] === 'text-red-600' ? 'text-red-200' : 'text-white'}`}>
                {trump ? TRUMP_SYMBOL[trump] : ''}
              </span>
              <span> by {declarer !== undefined ? (names[declarer] ?? `Seat ${declarer}`) : '?'}</span>
              <span className="ml-2 opacity-80">· {declarerTricks}/{tricksNeeded} tricks</span>
            </div>
          )}
        </div>

        {/* Score breakdown */}
        <div className="px-5 py-4 space-y-2">
          <div className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">This Deal</div>
          {([0, 1, 2, 3] as SeatIndex[]).map((s) => (
            <div key={s} className="flex items-center justify-between text-sm">
              <span className="font-medium text-gray-800 truncate max-w-[160px]">
                {names[s] ?? `Seat ${s}`}
                {s === declarer && <span className="ml-1 text-xs text-gray-400">(declarer)</span>}
              </span>
              <span className={`font-bold text-base tabular-nums ${scoreChange[s] > 0 ? 'text-emerald-600' : scoreChange[s] < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                {scoreChange[s] > 0 ? `+${scoreChange[s]}` : scoreChange[s] === 0 ? '—' : scoreChange[s]}
              </span>
            </div>
          ))}

          <div className="border-t border-gray-200 mt-3 pt-3">
            <div className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Running Total</div>
            {([0, 1, 2, 3] as SeatIndex[]).map((s) => (
              <div key={s} className="flex items-center justify-between text-sm">
                <span className="text-gray-700 truncate max-w-[160px]">{names[s] ?? `Seat ${s}`}</span>
                <span className="font-bold tabular-nums text-gray-900">{scores[s]}</span>
              </div>
            ))}
          </div>
        </div>

        {/* CTA */}
        <div className="px-5 pb-8 pt-1">
          <button
            onClick={onNextDeal}
            className="w-full bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white font-bold text-base rounded-xl py-4 transition"
          >
            Next Deal →
          </button>
        </div>
      </div>
    </div>
  );
}
