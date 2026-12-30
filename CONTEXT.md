# Magermoney

Personal multi-currency finance tracker. Each user sees only their own data; users never interact. It tracks where the money is, what comes in, what goes out, and how fast savings goals are being reached. Replaces a long-lived Google Sheet.

## Language

### Money and rates

**Money**:
An exact decimal amount together with its currency (fiat or crypto). Never a bare number, never a float.

**Rate**:
The price of one currency in another on a given date. Rates are dated; a conversion always names which date's rate it used.

**Display currency**:
The currency every amount on screen is converted into right now. Switchable on any screen from the user's list of Reporting currencies; one of them is the default. Stored amounts never change when it switches.
_Avoid_: Base currency, main currency

**Reporting currencies**:
The user-chosen list of currencies offered by the Display currency switch. Any currency with a Rate can be in it.
_Avoid_: Supported currencies

### Where the money is

**Account**:
A place that holds Money in exactly one currency: a bank account, a card, a deposit, a broker, a crypto wallet, or cash. Belongs to a bank (or wallet provider) and a country. May be flagged as a Spending account, and may be pinned to the Home screen with the star on its own screen. An Account holds one currency, so a wallet with several coins is several Accounts sharing a Provider.

**Provider**:
The bank, broker, exchange or wallet an Account belongs to (the `bank` field). Accounts are shown grouped by Provider.
_Avoid_: Institution, group

**Card type**:
Whether a card Account is debit or credit. Only a credit card may hold a negative balance.

**Spending account**:
An Account whose balance is what is available until payday. Everything not flagged is treated as savings. Home divides the combined balance of active Spending accounts by the days to the next pay day, including today and excluding the pay day. This needs no Month close.
_Avoid_: Card, current account
_Avoid_: Card (a card is a kind of Account), balance (that is the Account's amount)

**Pinned account**:
An Account the user chose to see in the row of cards under the Home total. With no pins the row shows the first six active Accounts in the user’s order. Once anything is pinned, it shows exactly the pinned Accounts. Pinning is a star on the Account's own screen, next to its menu — never a field in the Account form.
_Avoid_: Favourite, primary (that is the Income source's word). The star is the icon; «pinned» is still the word, in code and in prose.

**Balance entry**:
A dated statement "Account X held amount Y". An Account's current balance is its latest Balance entry; earlier entries are kept. Balances are declared, not computed from transactions. Only the newest entry of an Account may be edited or deleted; older ones are history. One written by hand cannot be deleted once Spends of the Account have changed after it, only corrected. An entry made by a Transfer, an Inflow or a Spend is changed only through that record. An Account counts as updated on the day its owner last wrote its balance down: an entry made by a Transfer, an Inflow or a Spend moves the balance and is not an update. A balance is old from the thirtieth day after that update, by the owner's own calendar, or when none was ever written: the app offers to put it right, and only one figure depends on it: with an old Spending account there is a Plan without fact. An entry its owner wrote with the balance the Account already had confirms it: it is an entry and an update like any other, but nothing moved, so it is no operation. An entry made in a round over old balances is for an active Account: it is refused when the Account went to the archive before it was made, not when it only arrived later.
_Avoid_: Transaction, adjustment, update

**Transfer**:
A move of Money between two of the user's Accounts on a date. Produces one Balance entry on each side; when currencies differ, the amount sent and the amount received are both declared and the realised rate and fee are derived. A Transfer never changes total capital except by its fee. A Transfer can be edited or deleted only while both of its Balance entries are still the newest on their Accounts.
_Avoid_: Exchange, conversion, swap

### What comes in

**Income source**:
A recurring origin of income with a monthly gross amount, tax rate, commission rate, a pay schedule (days of month) and an active period. Net is derived, never stored: gross × (1 − tax) × (1 − commission). At most one personal source is marked primary. A source with no pay days is irregular: it counts in the month plan with its expected amount (which may be zero) and never appears among upcoming events. One-off receipts belong to such a source ("Other"), so every Inflow has a source.
_Avoid_: Salary, job

**Pay schedule**:
The days of the month on which an Income source is expected to pay. The monthly net is split evenly across them; the last payout of the month absorbs the rounding remainder. A pay day beyond the month's length falls on the month's last day. The primary source sets the countdown when it has a payout ahead. Otherwise the earliest personal schedule does. A source must be active on the payout date and may start after today. Payday today is zero. Payouts through the date marked received are no longer expected. Only an Inflow records money (ADR 0036).

**Active period**:
The dates between which an Income source, Expense or Budget counts towards current totals. Nothing is deleted when it ends; history keeps referring to it.
One rule for every plan figure (Home, the three ledgers of the Plan, the plan a Month close freezes): what is active today counts, what has not started or is over does not; only a ledger read for another month counts what was active on any day of it, and says so.
_Avoid_: Disabled, archived, deleted

**Separate income**:
Income of another person, marked on the Income source for its entire history. The source and its Inflows appear in Income and in calendar-year results, alongside personal income. A separate source cannot be primary or have an Account. All plan, pay and Month close calculations use personal income only (ADR 0034).

**Inflow**:
An actual dated receipt of money from an Income source, in its own currency, optionally with the USD rate realised that day. May be credited to an Account, producing one Balance entry (new balance = latest balance + credited amount). When the Account's currency differs, both amounts are declared — the Inflow amount and the credited amount — and the realised rate is derived, exactly as for a cross-currency Transfer; nothing is converted automatically. A credited Inflow must be the newest entry on its Account when recorded, and can be edited or deleted only while it still is.
_Avoid_: Поступление as a separate concept from Inflow, transaction

### What goes out

**Expense**:
A fixed recurring obligation with a known amount, a period (monthly or yearly), an Expense category and an active period. Yearly expenses are normalised to monthly for totals.
_Avoid_: Subscription (a subscription is a kind of Expense), payment, bill

**Expense category**:
The one group an Expense belongs to in the Plan. Essentials («Обязательные»), Subscriptions («Подписки») and Other («Прочее») are suggested names. The person chooses what belongs in each. Moving an Expense changes the two category totals and leaves the Planned monthly outgo alone (ADR 0038).
_Avoid_: Essential flag, minimum

**Budget**:
A variable spending category (groceries, restaurants, taxi) with a monthly limit chosen by the user. Unlike an Expense, the actual amount is not known in advance: it is the sum of the Spends recorded under the Budget in the Plan period, each at the rate of its day (ADR 0040). The limit is for one Plan period: it does not grow when the month is closed late, and what is left of it is not carried over. With no month closed in the app a Budget counts the calendar month.
_Avoid_: Allowance, envelope, category (on its own)

**Spend**:
Money already spent, recorded by the person: an amount in a currency, a day, an Account, a Budget or none, and a note. On screen «Трата». A balance is never computed from Spends. One given in answer to «На что ушло» is in that balance already and never moves the Account. A quick one, from «+», is taken off when its day is after the last balance written by hand and not when before; on the same day the person says which. A later change or deletion adds a Balance entry with the difference, unless a balance was written by hand since. It belongs to a Budget's period by its day, and on the day of a Month close by the moment it was recorded (ADR 0040).
_Avoid_: Expense (that is planned and repeats), transaction, purchase, «расход» on screen

**Planned monthly outgo**:
Sum of monthly-normalised Expenses plus sum of Budget limits.
_Avoid_: Expenses total, costs

**Plan period**:
The days the month's plan is set against: from the day after a Month close to the same day of the next month, when the next close is due. Always one month. Once it is over and the month is not closed, there is only a Plan without fact.
_Avoid_: Month (on its own), calendar month

**Plan of the period**:
What a Plan period costs: every charge dated in it, the yearly ones in full, plus Budgets, Expenses with no day, and the Yearly reserve. The same as the Planned monthly outgo unless a yearly payment falls in it or an Expense began or ended.

**Yearly reserve**:
The twelfths of the yearly Expenses that are not charged in this Plan period. Neither gone nor free.

**Outflows to date**:
What has gone from the Accounts since the last Month close: what they held then, plus personal Inflows, less what they hold now, at today's rates. On screen «Ушло». A Transfer between own Accounts and the price of an Asset bought are not in it. True for the day of the oldest balance among the Spending accounts, and that day is always shown with it. Becomes the month's Outflows at the close, which may differ by the move of the rates. Known from the balances only. What is recorded by Budgets is another fact, and the two are never added up or subtracted (ADR 0040).
_Avoid_: Spent (that is what a Budget has, the sum of its Spends)

**Free**:
What may still be spent before the Plan period ends: the smaller of what the plan leaves and what the Spending accounts hold over the charges before the next pay day. On screen «Свободно». Never money that has not come yet, and a charge counts as not gone until the balances show it: a doubt makes it smaller, not larger.
_Avoid_: Remainder (that is net income minus the plan), available until payday (that is the balance itself, with nothing taken off)

**Plan without fact**:
What is shown when nobody can say what has gone: the plan and its charges, named as a plan, with the reason and what puts it right (ADR 0033). On screen «План, без факта».
_Avoid_: Estimate, forecast

### Where it is going

**Goal**:
Something being saved for, with an optional target date. The target is fixed, a number of months of the spending plan, or a percentage of one income source’s annual take-home pay. Each Goal counts its own Accounts first. A shared Account funds Goals in priority order, with the last one taking the remainder (ADR 0035). An archived Account stays linked and is not counted.
_Avoid_: Category, savings category, bucket

**Goal pace**:
How much a Goal's money grew a month, on average, between the ends of its last months (six closings at most, two at least), at today's rates. Only ended months in which the balance of every linked Account is known count: the first balance somebody writes down is not money put aside.
_Avoid_: speed, contribution

**Goal outlook**:
What the pace says of a Goal: when it gets there (a month, never a day), whether that is by the target date, and how much a month it would take. One exact division read three ways, so the three never disagree. Without a pace, a Rate or a balance there is no outlook, only the reason.

**Asset**:
Something owned that has an estimated value but is not Money on an Account, e.g. a car. Has a history of valuations and may or may not count towards total capital. Never a Goal, and never part of a Snapshot.
_Avoid_: Purchase, property

**Month close**:
Fixing a Snapshot for the month just ended, done by hand once that month's money has arrived (usually after the 10th of the next month). A close made in December is November's. A closed month runs from the day after the previous close to the day of this one, so its Inflows and its capital change cover the same days. What is recorded on the day of a close after it belongs to the month that goes on: there the order decides, not the date.
_Avoid_: Month end (the close is not on the last day), draft

**Snapshot**:
What a Month close fixes: the balance of every active Account, every Rate of that day, the month's Planned monthly outgo, and a comment. Taken by the server when the user closes the month; nothing is stored before that. Money on Accounts only, never Assets. Totals in any Display currency are derived from it later. Only the most recent closed month can be closed again, and only during the calendar month in which it was closed. The action is «Закрыть заново» in Russian and “Retake” in English.
A legacy Snapshot (imported from the spreadsheet) holds only pre-summed totals in USD, EUR and RUB and cannot be re-derived in other currencies.
_Avoid_: History row, month record

**Saved**:
For a closed month: the change of capital minus Revaluation, i.e. each Account's balance change valued at the closing Rates. Equals personal Inflows minus Outflows. Excludes Revaluation, so market and FX noise never counts as saving.
_Avoid_: Delta, change in capital (that is the whole difference between two Snapshots)

**Revaluation**:
The part of a month's capital change caused only by Rates moving while balances stayed the same.
_Avoid_: FX, market, unrealised gain

**Outflows**:
The remainder of a month's capital change after personal Inflows and Revaluation (personal Inflows minus Saved): spending and purchases. One figure per month, set against the Planned monthly outgo frozen in its Snapshot; never split by Budget.
_Avoid_: Expenses (those are the planned recurring obligations), Spends (those are recorded by the person)

### On the device

**Unsaved write**:
A write the person made without a connection that the server refused when it was finally sent. The account might have been deleted meanwhile, or a newer balance might have arrived from another device. The device keeps it until the person retries it, puts it right in its own form (creates only), or removes it. A card above every screen counts these writes. Only the person who made a write sees it (ADR 0010).
_Avoid_: Failed write, error, conflict. A write that is merely waiting for a connection, or for its owner to sign in again after the session lapsed (ADR 0011), is parked, not unsaved.

**Device lock**:
What closes the screen of this app on one device until the person proves it is them: a PIN, and a Passkey if there is one. It belongs to one person in one browser or installed app. It hides the screen; it does not encrypt anything and is not a sign-in (ADR 0024). On screen «Блокировка экрана».
_Avoid_: Password, encryption, session

**PIN**:
The six digits that open the Device lock. The device keeps only a way to check them. Forgotten, it is taken off by an ordinary sign-in to the same account.
_Avoid_: Code, password

**Passkey**:
The key that lets the device's own check (Face ID, a fingerprint, Windows Hello) open the Device lock with one press. An addition to the PIN, never instead of it. On screen it goes by the name of that check, never «passkey».
_Avoid_: Biometrics (the app never sees them)

### Views (not stored)

**Dashboard**:
The home screen: a read model assembled from Accounts, Assets, Income sources, Inflows, Expenses, Budgets, Snapshots and Rates. Shows total capital with what was Saved and what the rates did since the last close; what is Free of the Plan period as a vessel, and why there is no fact when there is none; the daily amount and days until payday with five weeks of payouts and charges; Saved by month; and the Accounts by currency. The history of the money on the Accounts is not here but in Savings analytics. Has no data of its own.

**Savings analytics**:
A read model over Snapshots and Inflows (the Итоги segment): per closed month Saved, Revaluation, Inflows and Outflows; for the year, Saved so far, the monthly average and a year-end forecast. The money on the Accounts month by month stands under them.

**Income history**:
A calendar view of personal and separate income by year and month («Доход по годам», ADR 0039). It uses the same display currency as the Dashboard. For a month from the sheet it reads the saved total in that currency (USD, EUR or RUB). A month with Inflows uses those receipts and their dated rates. Changing the currency preserves the selected year and the open months.
