# Singaporean Bridge AI Strategy

This document explains how the AI bots play Singaporean Bridge.

## Overview

The AI operates in three phases:
1. **Bidding** - Determining what level to bid and which suit (trump)
2. **Partner Calling** - Selecting a card to call as partner
3. **Card Play** - Playing cards strategically during the trick phase

---

## 1. Bidding Strategy

### Point Counting

Points are calculated using standard bridge values with a distribution bonus:

```
Card Values:
- Ace = 4 points
- King = 3 points
- Queen = 2 points
- Jack = 1 point

Distribution Bonus:
- +1 point per long suit (5+ cards)
```

**Example:** 
- Hand with A♠, K♥, Q♦, 7♣, 6♣, 5♣, 4♣, 3♣, 2♣, and other low cards
- High card points: 4 + 3 + 2 = 9
- Distribution: Clubs suit has 7 cards (5+ cards) = +1
- **Total: 10 points**

### Bid Level Selection

The AI calculates its optimal bid level based on point total:

```
20+ points → Bid Level 3
17-19 points → Bid Level 2
13-16 points → Bid Level 1
<13 points → Pass
```

### Trump Suit Selection

The AI chooses trump by analyzing point strength in each suit:

```
1. Calculate points in each suit separately
2. Choose suit with highest point total
3. Tiebreaker: longest suit (most cards)
```

**Example:**
- Spades: A♠, K♠, 5♠ = 7 points, 3 cards
- Hearts: Q♥, J♥, 9♥, 8♥ = 3 points, 4 cards
- Diamonds: A♦, 4♦ = 4 points, 2 cards
- Clubs: K♣, 7♣, 6♣ = 3 points, 3 cards
- **Trump choice: Spades** (highest points)

### Responding to Existing Bid

The bot compares its preferred bid with the current bid using the engine's auction order. At the same level the order is clubs, diamonds, hearts, spades, then no trump. A hand worth 1♠ can bid over 1♣. The same hand passes over 1NT.

## 2. Partner Calling Strategy

Smart reads the trump suit from the winning bid. It calls the highest missing ace, king, or queen of trump. If it holds all three, it calls the highest missing card in a side suit. In no trump, it considers all four suits. For example, holding K♠ and Q♠ in a spade contract, it calls A♠.

## 3. Card Play Strategy

Smart starts with the legal cards in its hand. It knows declarer's seat and can see whether it holds the called card. The holder can therefore help declarer before anyone else knows the partnership. Once the called card appears, each defender also knows who the other defender is.

When a known teammate is winning, Smart follows low or discards a low side card if it can. Otherwise it checks which legal cards beat the current winner using the engine's trick rules. In last seat it takes the trick with the cheapest winner it has. For example, if hearts are trump and the bot has no clubs, 2♥ can beat A♣. If another player has already trumped with 6♥, the bot needs a higher heart.

Earlier in the trick, Smart sometimes plays low in second seat or plays a winning king in third seat to draw out the ace. On lead, the declaring side can lead a suit its known teammate has run out of.

### Partner Detection

The AI detects when partner has run out of a suit by analyzing trick history:

```
For each completed trick:
  1. Identify which suit was led
  2. Check what partner played
  3. If partner didn't follow suit → Partner is out of that suit
  
Result: Can "feed" that suit on opening lead
```

**Example:**
- Trick 1: West leads ♠5, Partner (North) plays ♦K (not spades)
- **Inference: Partner has no Spades left**
- AI (South) can now lead spades on opening lead to help partner trump

### Difficulty Modes

- **Random**: Plays random legal card (ignores all strategy)
- **Smart**: Uses full decision tree above

---

## Summary of AI Behavior

### Strengths
✅ Reasonable point counting with distribution bonus  
✅ Competitive bidding (not predictable)  
✅ Partner cooperation when partnership confirmed  
✅ Avoids wasting high cards on unwinnable tricks  
✅ Feeds partner suits they're missing  
✅ Protects partner's winning cards  

### Current Limitations
❌ Doesn't count opponent cards  
❌ Doesn't plan multiple tricks ahead  
❌ Doesn't consider risk vs. reward in edge cases  

---

## Code Structure

**File:** `apps/server/src/bot.ts`

Key functions:
- `countPoints(hand)` - Calculate hand value with distribution bonus
- `bestSuit(hand)` - Select trump suit by point analysis
- `botBid(view, difficulty)` - Bidding logic
- `botCallPartner(view, difficulty)` - Partner card selection
- `botPlay(view, hand, difficulty)` - Card play logic
- `knownTeammate(view, hand)` - Identify a teammate using public play or the bot's own called card
- `trickWinner(trick, trump)` - Shared game rule for deciding who wins a trick
