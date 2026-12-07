"""A small formula language for entry and exit rules. No Qt, no candle data.

A formula is a list of lines. All but the last define named series; the last is
the condition, evaluated on each bar:

    mid = sma(close, 20)
    close < bollinger_lower(close, 20, 2) and volume > 2 * sma(volume, 50)

The names are the bar's own fields — `open`, `high`, `low`, `close`, `volume` —
plus anything a line above defined. Values are series: every expression is a
number per bar, and the condition is a truth per bar.

Operators, loosest first: `or`, `and`, `not`, the comparisons
(`< <= > >= == !=`), then `+ -`, `* / %`, a right-associative `^`, and a unary
minus. Parentheses group. `#` starts a comment.

This module only parses and checks a formula. It says whether the syntax is
sound, whether every name is known and every function is called with the right
number of arguments. It does not evaluate anything, and it does not know what a
series looks like — that is the walk's job, later.

Errors carry a line and column so the editor can point at the character:

    line 2, column 9: unknown name 'clsoe'
"""

from __future__ import annotations

import copy

import re
from dataclasses import dataclass, field

__all__ = [
    "ENTRY_FIELDS",
    "EXIT_FIELDS",
    "EXIT_FUNCTIONS",
    "FIELDS",
    "FIELD_NOTES",
    "FUNCTIONS",
    "FUNCTION_NOTES",
    "HINT",
    "NO_HISTORY",
    "PM_ENTRY_FIELDS",
    "PM_EXIT_FIELDS",
    "POLYMARKET_FIELDS",
    "Assignment",
    "Binary",
    "Call",
    "Formula",
    "FormulaError",
    "Name",
    "Number",
    "Token",
    "Unary",
    "parse",
    "scan",
    "tokens_to_text",
]

# The fields every bar carries.
FIELDS = ("open", "high", "low", "close", "volume")

# What an exit rule can see: the open trade, not the bar. `pnl`, `tp` and `sl`
# are percentages; `price` is the close while the trade is open.
EXIT_FIELDS = ("price", "entry", "tp", "sl", "pnl", "bars")

# Market words a rule may mention but nothing here carries: there is no model
# probability, spread, book or expiry in the candle store. They validate, and
# they evaluate to nothing, so a rule that leans on one says so rather than
# quietly reading zero.
NO_HISTORY = ("model_p", "model_p_down", "spread", "liquidity", "days_left")

# The entry vocabulary: the bar, plus those words, and `price` — the close,
# the market price a Polymarket-style rule names.
ENTRY_FIELDS = FIELDS + NO_HISTORY + ("price",)

# The Polymarket venue's words, next to the Binance bar's own: a rule on a
# five-minute market may mix candle indicators with the share price. The price
# is the Up share's (a Down share is 1 - up_price); `minute` is how far into the
# window the decision is (1 to 4) and `seconds_left` what remains of it. `fair` is the
# Up share's price implied by Bitcoin's own move since the window opened (`binary_price`),
# and `move` that move in percent: `fair - up_price` is how far the market lags the move.
POLYMARKET_FIELDS = ("up_price", "down_price", "seconds_left", "minute", "fair", "move", "price_age")
PM_ENTRY_FIELDS = FIELDS + ("price",) + POLYMARKET_FIELDS
PM_EXIT_FIELDS = EXIT_FIELDS + FIELDS + POLYMARKET_FIELDS

# A line about each word, shown when it is selected in the code tab.
FIELD_NOTES: dict[str, str] = {
    "up_price": "the price of an Up share, 0 to 1 (the market's chance of Up)",
    "down_price": "the price of a Down share, 0 to 1 (1 minus up_price)",
    "seconds_left": "seconds until the five-minute market settles",
    "minute": "minutes into the market when the rule is checked, 1 to 4",
    "fair": "the Up share's price implied by Bitcoin's move since the window opened and its recent volatility, 0 to 1 (fair - up_price: how far the market lags)",
    "move": "Bitcoin's change since the window opened, in percent",
    "price_age": "seconds since the last trade the up_price comes from (live it is always about 0; in the history it is often tens of seconds, which is what a backtest on stale prices can exploit)",
    "open": "the bar's opening price",
    "high": "the bar's highest price",
    "low": "the bar's lowest price",
    "close": "the bar's closing price",
    "volume": "how much traded in the bar",
    "price": "the close while the trade is open",
    "entry": "the price the trade was entered at",
    "tp": "the take-profit target, as a percentage",
    "sl": "the stop-loss level, as a percentage",
    "pnl": "the open profit or loss, as a percentage",
    "bars": "how many bars the trade has been open",
    "model_p": "P(up) from an ML model — only a strategy made in the ML builder has it",
    "model_p_down": "P(down) from the same model: 1 - model_p, so the two always add up to 1",
    "spread": "the bid/ask spread — no history in a backtest",
    "liquidity": "how deep the book is — no history in a backtest",
    "days_left": "days until the market closes — no history in a backtest",
}

# A line about each function, shown beside its name in the code tab.
FUNCTION_NOTES: dict[str, str] = {
    "abs": "absolute value",
    "sqrt": "square root",
    "log": "natural logarithm",
    "min": "the smaller of two values",
    "max": "the larger of two values",
    "sma": "simple moving average of a series over N bars",
    "ema": "exponential moving average over N bars",
    "rsi": "relative strength index over N bars",
    "highest": "the highest value over N bars",
    "lowest": "the lowest value over N bars",
    "stdev": "the standard deviation over N bars",
    "zscore": "how far from the mean, in standard deviations",
    "change": "the difference over N bars",
    "shift": "the value N bars ago",
    "bollinger_lower": "the lower Bollinger band, from a period and deviations",
    "bollinger_middle": "the middle Bollinger band, from a period and deviations",
    "bollinger_upper": "the upper Bollinger band, from a period and deviations",
    "macd": "MACD line: the fast EMA minus the slow EMA",
    "macd_signal": "the EMA of the MACD line (the signal line)",
    "macd_hist": "MACD line minus its signal line",
    "roc": "rate of change over N bars, in percent",
    "atr": "average true range over N bars (a simple average), in price",
    "atr_pct": "average true range as a percent of the close: how big a bar is",
    "stoch_k": "stochastic %K: where the close sits between the lowest low and highest high of N bars, 0 to 100",
    "stoch_d": "stochastic %D: the %K averaged over a few bars",
    "williams_r": "Williams %R: -100 at the N-bar low, 0 at the N-bar high",
    "donchian_upper": "the highest high of the last N bars (the breakout level)",
    "donchian_lower": "the lowest low of the last N bars",
    "vwap": "volume-weighted average price of the last N bars",
    "volume_ratio": "this bar's volume over its N-bar average: above 1 is unusual activity",
    "percent_b": "where a series sits in its Bollinger bands: 0 on the lower band, 1 on the upper",
    "bandwidth": "Bollinger band width in percent of the middle band: how squeezed the market is",
}

# name -> (min arguments, max arguments). A `series` argument is any
# expression; a period is a number of bars.
FUNCTIONS: dict[str, tuple[int, int]] = {
    "abs": (1, 1),
    "sqrt": (1, 1),
    "log": (1, 1),
    "min": (2, 2),
    "max": (2, 2),
    "sma": (2, 2),          # sma(series, period)
    "ema": (2, 2),          # ema(series, period)
    "rsi": (2, 2),          # rsi(series, period)
    "highest": (2, 2),      # highest(series, period)
    "lowest": (2, 2),       # lowest(series, period)
    "stdev": (2, 2),        # stdev(series, period)
    "zscore": (2, 2),       # zscore(series, period)
    "change": (2, 2),       # change(series, bars)
    "shift": (2, 2),        # shift(series, bars)
    "bollinger_lower": (3, 3),   # bollinger_lower(series, period, deviations)
    "bollinger_middle": (3, 3),
    "bollinger_upper": (3, 3),
    # Signal measures built from the ones above (see _COMPOSITES): they are
    # rewritten into those functions when a rule is parsed, so every evaluator
    # (list walk, NumPy, streaming) reads them without knowing about them.
    "macd": (3, 3),              # macd(series, fast, slow)
    "macd_signal": (4, 4),       # macd_signal(series, fast, slow, signal)
    "macd_hist": (4, 4),
    "roc": (2, 2),               # roc(series, bars): the change, in percent
    "atr": (1, 1),               # atr(period): average true range, in price
    "atr_pct": (1, 1),           # atr(period) as a percent of the close
    "stoch_k": (1, 1),           # stoch_k(period): where the close sits in the high-low range, 0 to 100
    "stoch_d": (2, 2),           # stoch_d(period, smoothing)
    "williams_r": (1, 1),        # -100 to 0
    "donchian_upper": (1, 1),    # the highest high of N bars
    "donchian_lower": (1, 1),    # the lowest low of N bars
    "vwap": (1, 1),              # volume-weighted average close of N bars
    "volume_ratio": (1, 1),      # volume over its N-bar average
    "percent_b": (3, 3),         # percent_b(series, period, deviations): 0 at the lower band, 1 at the upper
    "bandwidth": (3, 3),         # the Bollinger band width, in percent of the middle
}

# The functions an exit rule may call: maths, not indicators. Indicators say
# where price has been; an exit says what to do with a trade that is open.
EXIT_FUNCTIONS: dict[str, tuple[int, int]] = {
    "abs": (1, 1),
    "sqrt": (1, 1),
    "min": (2, 2),
    "max": (2, 2),
}

# A one-line crib the editor can show under the text.
HINT = (
    "fields: open high low close volume  ·  "
    "functions: sma ema rsi highest lowest change shift "
    "bollinger_lower bollinger_middle bollinger_upper abs min max sqrt  ·  "
    "one condition, optionally after `name = …` lines"
)

_COMPARISONS = ("<=", ">=", "==", "!=", "<", ">")
_KEYWORDS = ("and", "or", "not")


class FormulaError(Exception):
    """A formula that does not parse, or does not check out."""

    def __init__(self, message: str, line: int = 1, column: int = 1) -> None:
        self.message = message
        self.line = max(1, int(line))
        self.column = max(1, int(column))
        super().__init__(str(self))

    def __str__(self) -> str:
        return f"line {self.line}, column {self.column}: {self.message}"


# -- the tree ---------------------------------------------------------------


@dataclass(frozen=True)
class Number:
    value: float


@dataclass(frozen=True)
class Name:
    name: str
    # Where it appeared, for error messages. Not part of equality: two parsed
    # trees should compare equal on their shape, not on their coordinates.
    line: int = field(default=1, compare=False, repr=False)
    column: int = field(default=1, compare=False, repr=False)


@dataclass(frozen=True)
class Call:
    func: str
    args: tuple
    line: int = field(default=1, compare=False, repr=False)
    column: int = field(default=1, compare=False, repr=False)


@dataclass(frozen=True)
class Unary:
    op: str
    operand: object


@dataclass(frozen=True)
class Binary:
    op: str
    left: object
    right: object


@dataclass(frozen=True)
class Assignment:
    name: str
    value: object
    line: int = field(default=1, compare=False, repr=False)
    column: int = field(default=1, compare=False, repr=False)


@dataclass(frozen=True)
class Formula:
    """A parsed, checked formula: named series, then the condition."""

    source: str = ""
    assignments: tuple = ()
    condition: object | None = None
    # The vocabulary this formula was checked against. Not part of the tree's
    # shape, so two formulas compare equal on what they say, not on what they
    # were allowed to say it with.
    fields: tuple = field(default=FIELDS, compare=False, repr=False)

    @property
    def empty(self) -> bool:
        return self.condition is None and not self.assignments

    @property
    def series_names(self) -> tuple:
        return tuple(assignment.name for assignment in self.assignments)


# -- the scanner ------------------------------------------------------------


@dataclass(frozen=True)
class Token:
    kind: str  # "number" | "name" | "op" | "newline"
    text: str
    pos: int
    line: int
    column: int


_TOKEN = re.compile(
    r"(?P<space>[ \t\f\v]+)"
    r"|(?P<comment>\#[^\n]*)"
    r"|(?P<newline>\r\n|\r|\n|;)"
    r"|(?P<number>\d+\.\d*|\.\d+|\d+)"
    r"|(?P<name>[A-Za-z_][A-Za-z_0-9]*)"
    r"|(?P<op><=|>=|==|!=|<|>|\+|-|\*|/|%|\^|=|\(|\)|,)"
)


def _linecol(text: str, pos: int) -> tuple[int, int]:
    line = text.count("\n", 0, pos) + 1
    column = pos - text.rfind("\n", 0, pos)
    return line, column


def scan(text: str) -> list[Token]:
    tokens: list[Token] = []
    pos = 0
    for match in _TOKEN.finditer(text):
        if match.start() != pos:
            line, column = _linecol(text, pos)
            raise FormulaError(
                f"unexpected character {text[pos]!r}", line, column
            )
        pos = match.end()
        if match.lastgroup in ("space", "comment"):
            continue
        line, column = _linecol(text, match.start())
        tokens.append(
            Token(str(match.lastgroup), match.group(), match.start(), line, column)
        )
    if pos != len(text):
        line, column = _linecol(text, pos)
        raise FormulaError(f"unexpected character {text[pos]!r}", line, column)
    return tokens


# -- the parser -------------------------------------------------------------


class _Parser:
    def __init__(self, tokens: list[Token], text: str) -> None:
        self.tokens = tokens
        self.text = text
        self.i = 0

    # -- cursor ------------------------------------------------------------

    def _peek(self) -> Token | None:
        return self.tokens[self.i] if self.i < len(self.tokens) else None

    def _next(self) -> Token:
        """The next token. Callers have looked first; running out is a failure."""
        tok = self._peek()
        if tok is None:
            raise self._failure("unexpected end of the formula")
        self.i += 1
        return tok

    def _need(self) -> Token:
        """The token under the cursor, which must exist."""
        tok = self._peek()
        if tok is None:
            raise self._failure("unexpected end of the formula")
        return tok

    def _end(self) -> tuple[int, int]:
        return _linecol(self.text, len(self.text))

    def _failure(self, message: str) -> FormulaError:
        tok = self._peek()
        if tok is None:
            line, column = self._end()
        else:
            line, column = tok.line, tok.column
        return FormulaError(message, line, column)

    def _is_keyword(self, word: str) -> bool:
        tok = self._peek()
        return tok is not None and tok.kind == "name" and tok.text == word

    def _is_op(self, text: str) -> bool:
        tok = self._peek()
        return tok is not None and tok.kind == "op" and tok.text == text

    def _expect_op(self, text: str) -> Token:
        if not self._is_op(text):
            raise self._failure(f"expected {text!r}")
        return self._next()

    # -- grammar -----------------------------------------------------------

    def program(self) -> list[tuple[Token, object]]:
        statements: list[tuple[Token, object]] = []
        while self._peek() is not None:
            if self._need().kind == "newline":
                self._next()
                continue
            statements.append(self.statement())
            # A statement ends at a newline: two expressions on one line mean
            # an operator (or a newline) is missing.
            tok = self._peek()
            if tok is not None and tok.kind != "newline":
                raise self._failure(
                    f"unexpected {tok.text!r} — expected an operator or a "
                    "new line"
                )
        return statements

    def statement(self) -> tuple[Token, object]:
        first = self._need()
        node = self.expression()
        # `name = expr` is the only assignment shape.
        if isinstance(node, Name) and self._is_op("="):
            self._next()
            value = self.expression()
            node = Assignment(
                node.name, value, line=first.line, column=first.column
            )
        return first, node

    def expression(self) -> object:
        return self.or_expr()

    def or_expr(self) -> object:
        node = self.and_expr()
        while self._is_keyword("or"):
            self._next()
            node = Binary("or", node, self.and_expr())
        return node

    def and_expr(self) -> object:
        node = self.not_expr()
        while self._is_keyword("and"):
            self._next()
            node = Binary("and", node, self.not_expr())
        return node

    def not_expr(self) -> object:
        if self._is_keyword("not"):
            self._next()
            return Unary("not", self.not_expr())
        return self.comparison()

    def comparison(self) -> object:
        node = self.additive()
        tok = self._peek()
        if tok is not None and tok.kind == "op" and tok.text in _COMPARISONS:
            self._next()
            return Binary(tok.text, node, self.additive())
        return node

    def additive(self) -> object:
        node = self.multiplicative()
        while self._peek() is not None and self._need().kind == "op" and (
            self._need().text in ("+", "-")
        ):
            op = self._next().text
            node = Binary(op, node, self.multiplicative())
        return node

    def multiplicative(self) -> object:
        node = self.unary()
        while self._peek() is not None and self._need().kind == "op" and (
            self._need().text in ("*", "/", "%")
        ):
            op = self._next().text
            node = Binary(op, node, self.unary())
        return node

    def unary(self) -> object:
        if self._is_op("-"):
            self._next()
            return Unary("-", self.unary())
        if self._is_op("+"):
            self._next()
            return self.unary()
        return self.power()

    def power(self) -> object:
        node = self.primary()
        if self._is_op("^"):
            self._next()
            return Binary("^", node, self.unary())
        return node

    def primary(self) -> object:
        tok = self._peek()
        if tok is None:
            raise self._failure("unexpected end of formula")
        if tok.kind == "number":
            self._next()
            return Number(float(tok.text))
        if tok.kind == "name":
            self._next()
            if tok.text in _KEYWORDS:
                raise FormulaError(
                    f"{tok.text!r} cannot be used as a name",
                    tok.line,
                    tok.column,
                )
            if self._is_op("("):
                return self.call(tok)
            return Name(tok.text, line=tok.line, column=tok.column)
        if tok.kind == "op" and tok.text == "(":
            self._next()
            node = self.expression()
            self._expect_op(")")
            return node
        raise FormulaError(
            f"unexpected {tok.text!r}", tok.line, tok.column
        )

    def call(self, name_tok: Token) -> object:
        self._expect_op("(")
        args: list = []
        if not self._is_op(")"):
            args.append(self.expression())
            while self._is_op(","):
                self._next()
                args.append(self.expression())
        self._expect_op(")")
        return Call(
            name_tok.text,
            tuple(args),
            line=name_tok.line,
            column=name_tok.column,
        )


# -- the checks -------------------------------------------------------------


def _N(value):
    return Number(float(value))


def _call(func, *args):
    return Call(func, tuple(args))


def _bin(op, left, right):
    return Binary(op, left, right)


def _true_range():
    close_before = _call("shift", Name("close"), _N(1))
    return _call(
        "max",
        _bin("-", Name("high"), Name("low")),
        _call(
            "max",
            _call("abs", _bin("-", Name("high"), close_before)),
            _call("abs", _bin("-", Name("low"), _call("shift", Name("close"), _N(1)))),
        ),
    )


def _macd(series, fast, slow):
    return _bin("-", _call("ema", series, fast), _call("ema", copy.deepcopy(series), slow))


def _stoch_k(period):
    low = _call("lowest", Name("low"), period)
    span = _bin("-", _call("highest", Name("high"), copy.deepcopy(period)), _call("lowest", Name("low"), copy.deepcopy(period)))
    return _bin("*", _bin("/", _bin("-", Name("close"), low), span), _N(100))


def _bands(series, period, dev):
    return (
        _call("bollinger_lower", series, period, dev),
        _call("bollinger_upper", copy.deepcopy(series), copy.deepcopy(period), copy.deepcopy(dev)),
        _call("bollinger_middle", copy.deepcopy(series), copy.deepcopy(period), copy.deepcopy(dev)),
    )


# name -> function(*already expanded arguments) -> a tree of the base functions.
_COMPOSITES = {
    "macd": _macd,
    "macd_signal": lambda s, f, sl, sg: _call("ema", _macd(s, f, sl), sg),
    "macd_hist": lambda s, f, sl, sg: _bin("-", _macd(s, f, sl), _call("ema", _macd(copy.deepcopy(s), copy.deepcopy(f), copy.deepcopy(sl)), sg)),
    "roc": lambda s, n: _bin("*", _bin("/", _call("change", s, n), _call("shift", copy.deepcopy(s), copy.deepcopy(n))), _N(100)),
    "atr": lambda p: _call("sma", _true_range(), p),
    "atr_pct": lambda p: _bin("*", _bin("/", _call("sma", _true_range(), p), Name("close")), _N(100)),
    "stoch_k": _stoch_k,
    "stoch_d": lambda p, sm: _call("sma", _stoch_k(p), sm),
    "williams_r": lambda p: _bin("-", _stoch_k(p), _N(100)),
    "donchian_upper": lambda p: _call("highest", Name("high"), p),
    "donchian_lower": lambda p: _call("lowest", Name("low"), p),
    "vwap": lambda p: _bin("/", _call("sma", _bin("*", Name("close"), Name("volume")), p), _call("sma", Name("volume"), copy.deepcopy(p))),
    "volume_ratio": lambda p: _bin("/", Name("volume"), _call("sma", Name("volume"), p)),
    "percent_b": lambda s, p, d: (lambda lo, up, _m: _bin("/", _bin("-", copy.deepcopy(s), lo), _bin("-", up, copy.deepcopy(lo))))(*_bands(s, p, d)),
    "bandwidth": lambda s, p, d: (lambda lo, up, mid: _bin("*", _bin("/", _bin("-", up, lo), mid), _N(100)))(*_bands(s, p, d)),
}


def _expand(node):
    """The tree with every composite call rewritten into the base functions."""
    if isinstance(node, Name):
        return _ALIASES.get(node.name, node)
    if isinstance(node, Call):
        args = tuple(_expand(a) for a in node.args)
        build = _COMPOSITES.get(node.func)
        return build(*args) if build else Call(node.func, args, node.line, node.column)
    if isinstance(node, Unary):
        return Unary(node.op, _expand(node.operand))
    if isinstance(node, Binary):
        return Binary(node.op, _expand(node.left), _expand(node.right))
    if isinstance(node, Assignment):
        return Assignment(node.name, _expand(node.value), node.line, node.column)
    return node


def _check(node: object, scope: set[str], functions: dict) -> None:
    if isinstance(node, Number):
        return
    if isinstance(node, Name):
        if node.name in scope:
            return
        if node.name in FUNCTIONS or node.name in functions:
            raise FormulaError(
                f"{node.name!r} is a function — call it, e.g. "
                f"{node.name}(close, 20)",
                node.line,
                node.column,
            )
        raise FormulaError(f"unknown name {node.name!r}", node.line, node.column)
    if isinstance(node, Call):
        if node.func not in functions:
            if node.func in FUNCTIONS:
                hint = " — not here, this rule takes no indicators"
            elif node.func in FIELDS:
                hint = f" — {node.func!r} is a field, not a function"
            else:
                hint = ""
            raise FormulaError(
                f"unknown function {node.func!r}{hint}", node.line, node.column
            )
        low, high = functions[node.func]
        count = len(node.args)
        if not low <= count <= high:
            wanted = f"{low}" if low == high else f"{low} to {high}"
            raise FormulaError(
                f"{node.func}() takes {wanted} argument(s), got {count}",
                node.line,
                node.column,
            )
        for arg in node.args:
            _check(arg, scope, functions)
        return
    if isinstance(node, Unary):
        _check(node.operand, scope, functions)
        return
    if isinstance(node, Binary):
        _check(node.left, scope, functions)
        _check(node.right, scope, functions)
        return
    if isinstance(node, Assignment):
        _check(node.value, scope, functions)
        return
    raise FormulaError("internal: unknown node")  # pragma: no cover


def _validate(formula: Formula, functions: dict) -> None:
    scope: set[str] = set(formula.fields)
    for assignment in formula.assignments:
        if assignment.name in formula.fields:
            raise FormulaError(
                f"{assignment.name!r} is a field and cannot be reassigned",
                assignment.line,
                assignment.column,
            )
        if assignment.name in functions:
            raise FormulaError(
                f"{assignment.name!r} is a function and cannot be a name",
                assignment.line,
                assignment.column,
            )
        if assignment.name in scope:
            raise FormulaError(
                f"{assignment.name!r} is already defined",
                assignment.line,
                assignment.column,
            )
        _check(assignment.value, scope, functions)
        scope.add(assignment.name)
    if formula.condition is not None:
        _check(formula.condition, scope, functions)


def parse(
    text: str,
    fields: tuple = FIELDS,
    functions: dict | None = None,
) -> Formula:
    """Parse and check `text`. Raises `FormulaError` if it does not hold up.

    `fields` is the vocabulary of names the rule may use, and `functions` the
    calls it may make — an exit rule is given the trade's own words and no
    indicators.
    """
    if functions is None:
        functions = FUNCTIONS
    tokens = scan(text)
    parser = _Parser(tokens, text)
    statements = parser.program()
    if not statements:
        return Formula(fields=tuple(fields))

    heads, last = statements[:-1], statements[-1]
    assignments: list[Assignment] = []
    for tok, node in heads:
        if not isinstance(node, Assignment):
            raise FormulaError(
                "only the last line can be the condition", tok.line, tok.column
            )
        assignments.append(node)

    last_tok, last_node = last
    if isinstance(last_node, Assignment):
        raise FormulaError(
            "the last line must be the condition, not an assignment",
            last_tok.line,
            last_tok.column,
        )

    formula = Formula(
        source=text,
        assignments=tuple(assignments),
        condition=last_node,
        fields=tuple(fields),
    )
    _validate(formula, functions)
    if any(_has_composite(a.value) for a in assignments) or _has_composite(last_node):
        formula = Formula(
            source=text,
            assignments=tuple(_expand(a) for a in assignments),
            condition=_expand(last_node),
            fields=tuple(fields),
        )
    return formula


# Words that are shorthand for an expression: `model_p_down` is the model's P(down), always 1 - model_p.
_ALIASES = {"model_p_down": Binary("-", Number(1.0), Name("model_p"))}


def _has_composite(node) -> bool:
    if isinstance(node, Name):
        return node.name in _ALIASES
    if isinstance(node, Call):
        return node.func in _COMPOSITES or any(_has_composite(a) for a in node.args)
    if isinstance(node, Unary):
        return _has_composite(node.operand)
    if isinstance(node, Binary):
        return _has_composite(node.left) or _has_composite(node.right)
    return False


def tokens_to_text(tokens) -> str:
    """Join chip tokens back into formula text.

    A `None` token is an unfilled slot and contributes nothing, so the text
    will not parse until it is filled. Spacing is tidied so the result reads
    like the formula was typed: no gap inside `f(x)`, one after a comma.
    """
    parts = [str(token) for token in tokens if token not in (None, "")]
    text = " ".join(parts)
    text = text.replace("( ", "(").replace(" )", ")").replace(" ,", ",")
    text = text.replace(" (", "(")
    text = text.replace(",", ", ")
    return re.sub(r"[ \t]+", " ", text).strip()
