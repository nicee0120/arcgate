import { useState, useEffect, useCallback } from 'react'
import { createPublicClient, createWalletClient, custom, http, defineChain, parseAbi, parseEther, formatUnits, isAddress } from 'viem'
import * as chains from 'viem/chains'
import { publicActionsL1, publicActionsL2, walletActionsL1, walletActionsL2, getWithdrawals } from 'viem/op-stack'

// Uygulama adını sadece bu satırdan değiştir.
const APP_NAME = 'Layerwalk'

const { sepolia } = chains
const GIWA_EXP = 'https://sepolia-explorer.giwa.io'
const RH_EXP = 'https://explorer.testnet.chain.robinhood.com'
const RH_INBOX = '0xF2939afA86F6f933A3CE17fCAB007907B6b0B7a4' // Robinhood Chain Testnet Delayed Inbox (Sepolia)
const ARBSYS = '0x0000000000000000000000000000000000000064' // Arbitrum ArbSys precompile
const CLAIM_URL = 'https://portal.arbitrum.io/bridge?sourceChain=robinhood-chain-testnet&destinationChain=sepolia'

// viem'in kendi giwaSepolia tanımı varsa onu kullanır (viem'i güncelle), yoksa dokümandaki adreslerle tanımlar.
const giwa = chains.giwaSepolia ?? defineChain({
  id: 91342, name: 'GIWA Sepolia', sourceId: sepolia.id,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://sepolia-rpc.giwa.io'] } },
  blockExplorers: { default: { name: 'GIWA Explorer', url: GIWA_EXP } },
  contracts: {
    portal: { [sepolia.id]: { address: '0x956962C34687A954e611A83619ABaA37Ce6bC78A' } },
    l1StandardBridge: { [sepolia.id]: { address: '0x77b2ffc0F57598cAe1DB76cb398059cF5d10A7E7' } },
    // Doküman örneğindeki 3. adres; rolü (disputeGameFactory) doğrulanmadı.
    disputeGameFactory: { [sepolia.id]: { address: '0x37347caB2afaa49B776372279143D71ad1f354F6' } },
  },
})
const rh = defineChain({
  id: 46630, name: 'Robinhood Chain Testnet',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.testnet.chain.robinhood.com'] } },
  blockExplorers: { default: { name: 'Robinhood Explorer', url: RH_EXP } },
})

const l1 = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') }).extend(publicActionsL1())
const pg = createPublicClient({ chain: giwa, transport: http('https://sepolia-rpc.giwa.io') }).extend(publicActionsL2())
const pr = createPublicClient({ chain: rh, transport: http('https://rpc.testnet.chain.robinhood.com') })
const hyperevm = defineChain({
  id: 998, name: 'HyperEVM Testnet',
  nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.hyperliquid-testnet.xyz/evm'] } },
  blockExplorers: { default: { name: 'HyperEVMScan', url: 'https://testnet.hyperevmscan.io' } },
})
const mk = (chain, url) => createPublicClient({ chain, transport: http(url) })
const wal = (chain, account) => createWalletClient({ account, chain, transport: custom(window.ethereum) })
const wL1 = (a) => wal(sepolia, a).extend(walletActionsL1())
const wL2 = (a) => wal(giwa, a).extend(walletActionsL2())

const NETS = {
  sepolia: { name: 'Ethereum Sepolia', chain: sepolia, exp: 'https://sepolia.etherscan.io', pub: l1 },
  giwa: { name: 'GIWA Sepolia', chain: giwa, exp: GIWA_EXP, pub: pg, bs: true },
  robinhood: { name: 'Robinhood Chain Testnet', chain: rh, exp: RH_EXP, pub: pr, bs: true },
  base: { name: 'Base Sepolia', chain: chains.baseSepolia, exp: 'https://sepolia.basescan.org', pub: mk(chains.baseSepolia, 'https://sepolia.base.org') },
  avalanche: { name: 'Avalanche Fuji', chain: chains.avalancheFuji, exp: 'https://testnet.snowtrace.io', pub: mk(chains.avalancheFuji, 'https://api.avax-test.network/ext/bc/C/rpc'), sym: 'AVAX' },
  arbitrum: { name: 'Arbitrum Sepolia', chain: chains.arbitrumSepolia, exp: 'https://sepolia.arbiscan.io', pub: mk(chains.arbitrumSepolia, 'https://sepolia-rollup.arbitrum.io/rpc') },
  hyperevm: { name: 'HyperEVM Testnet', chain: hyperevm, exp: 'https://testnet.hyperevmscan.io', pub: mk(hyperevm, 'https://rpc.hyperliquid-testnet.xyz/evm'), sym: 'HYPE' },
}
const L2K = ['giwa', 'robinhood']

const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'])
const INBOX_ABI = parseAbi(['function depositEth() payable returns (uint256)'])
const ARBSYS_ABI = parseAbi(['function withdrawEth(address destination) payable returns (uint256)'])
const WS = { 'waiting-to-prove': 'Waiting for the proof window (a few hours)', 'ready-to-prove': 'Ready: prove on Ethereum', 'waiting-to-finalize': 'Proved. Waiting out the challenge period', 'ready-to-finalize': 'Ready: finalize on Ethereum', finalized: 'Completed' }

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(`${APP_NAME}_${k}`)) ?? d } catch { return d } }
const save = (k, v) => { try { localStorage.setItem(`${APP_NAME}_${k}`, JSON.stringify(v)) } catch { /* yoksay */ } }
const fmt = (v, d = 18) => (v == null ? '–' : Number(formatUnits(v, d)).toLocaleString('en-US', { maximumFractionDigits: 6 }))
const short = (s) => `${s.slice(0, 6)}…${s.slice(-4)}`
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase()

async function ensureChain(c) {
  const hex = '0x' + c.id.toString(16)
  if ((await window.ethereum.request({ method: 'eth_chainId' })) === hex) return
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] })
  } catch (e) {
    if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e
    await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: c.name, nativeCurrency: c.nativeCurrency, rpcUrls: c.rpcUrls.default.http, blockExplorerUrls: [c.blockExplorers.default.url] }] })
  }
}

async function readToken(net, ad, a) {
  const c = { address: ad, abi: ERC20 }, p = NETS[net].pub
  const [symbol, decimals, balance] = await Promise.all([
    p.readContract({ ...c, functionName: 'symbol' }),
    p.readContract({ ...c, functionName: 'decimals' }),
    p.readContract({ ...c, functionName: 'balanceOf', args: [a] }),
  ])
  return { address: ad, symbol, decimals: Number(decimals), balance }
}

// Explorer indeksindeki tüm ERC-20'leri bulur (cüzdanda görünmeyenler dahil), elle eklenenleri de okur.
async function discover(net, a, withCustom = true) {
  const map = new Map()
  try {
    const j = await (await fetch(`${NETS[net].exp}/api/v2/addresses/${a}/token-balances`)).json()
    for (const x of Array.isArray(j) ? j : []) {
      const t = x.token
      if (!t || (t.type && t.type !== 'ERC-20')) continue
      const ad = t.address_hash || t.address
      if (ad) map.set(ad.toLowerCase(), { address: ad, symbol: t.symbol || '?', decimals: Number(t.decimals ?? 18), balance: BigInt(x.value) })
    }
  } catch { /* explorer ulaşılamazsa elle eklenenlerle devam */ }
  if (withCustom) for (const ad of load(`custom_${net}`, [])) { try { map.set(ad.toLowerCase(), await readToken(net, ad, a)) } catch { /* yoksay */ } }
  return [...map.values()]
}

const wStatus = async (hash) => l1.getWithdrawalStatus({ receipt: await pg.getTransactionReceipt({ hash }), targetChain: giwa })

const css = `
@import url('https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;700;800&display=swap');
:root{--ink:#14262b;--tile:#24424a;--cel:#e3eee8;--paper:#f3f8f5;--line:#c4d8cf;--mute:#5d7a72;--acc:#1b6b5f;--bad:#a33a2c}
*{box-sizing:border-box}
:root{color-scheme:light}
select,option{background-color:#fff!important;color:#14262b!important}
body{margin:0;background:var(--cel);color:var(--ink);font-family:'Schibsted Grotesk',system-ui,sans-serif}
.roof{height:14px;background:radial-gradient(circle at 14px 0,var(--tile) 13px,transparent 14px) 0 0/28px 14px repeat-x}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:22px 5vw 8px}
.brand{font-size:30px;font-weight:800;letter-spacing:-1px}
.right{display:flex;align-items:center;gap:14px;font-size:14px;flex-wrap:wrap}
.right a{color:var(--tile)}
.wal{padding:9px 16px;border-radius:6px;border:1.5px solid var(--tile);background:transparent;color:var(--tile);font:inherit;font-weight:700;cursor:pointer}
.wal.on{background:var(--tile);color:var(--paper);cursor:default}
.body{display:flex;gap:5vw;padding:28px 5vw 64px;max-width:1040px;margin:0 auto;flex-wrap:wrap}
.nav{display:flex;flex-direction:column;gap:2px;min-width:160px}
.nav button{text-align:left;padding:10px 14px;border:0;border-left:3px solid transparent;background:none;font:inherit;font-size:17px;font-weight:500;color:var(--mute);cursor:pointer}
.nav button.on{border-left-color:var(--acc);color:var(--ink);font-weight:700}
.nav small{display:block;margin:18px 14px 0;color:var(--mute);line-height:1.5}
.panel{flex:1;min-width:290px;max-width:540px;background:var(--paper);border:1px solid var(--line);border-radius:6px;padding:26px}
h2{margin:0 0 4px;font-size:24px;letter-spacing:-.5px}
.sub{color:var(--mute);font-size:14px;margin:0 0 20px;line-height:1.5}
label{display:block;font-size:13px;font-weight:700;margin:16px 0 6px}
input,select{width:100%;padding:12px;border:1px solid var(--line);border-radius:6px;background:#fff;font:inherit;color:var(--ink)}
input:focus-visible,select:focus-visible,button:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.btn{width:100%;margin-top:18px;padding:14px;border:0;border-radius:6px;background:var(--ink);color:var(--paper);font:inherit;font-weight:700;font-size:16px;cursor:pointer}
.btn:disabled{opacity:.35;cursor:not-allowed}
.btn.sm{width:auto;margin:0;padding:7px 12px;font-size:13px}
.btn.alt{background:transparent;color:var(--ink);border:1.5px solid var(--ink)}
.route{display:flex;align-items:center;gap:10px;margin:2px 0 4px}
.route div{flex:1;padding:12px;border:1px solid var(--line);border-radius:6px;background:#fff}
.route b{display:block;font-size:15px}.route span{font-size:13px;color:var(--mute)}
.flip{border:1.5px solid var(--tile);background:none;color:var(--tile);width:36px;height:36px;border-radius:50%;font-size:17px;cursor:pointer;flex:none}
.row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:11px 0;border-bottom:1px solid var(--line);font-size:14px}
.row span{color:var(--mute)}.row b{font-weight:600;word-break:break-all;text-align:right}
.msg{margin-top:16px;padding:12px 14px;border-left:4px solid var(--tile);background:#fff;font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-all}
.msg.ok{border-color:var(--acc)}.msg.err{border-color:var(--bad);color:var(--bad)}
h3{margin:28px 0 4px;font-size:16px}
a{color:var(--acc)}
@media(max-width:700px){.nav{flex-direction:row;overflow-x:auto;width:100%}.nav button{border-left:0;border-bottom:3px solid transparent;white-space:nowrap}.nav button.on{border-bottom-color:var(--acc)}.nav small{display:none}}
`

export default function App() {
  const [tab, setTab] = useState('bridge')
  const [account, setAccount] = useState(null)
  const [bal, setBal] = useState({})
  const [taddr, setTaddr] = useState('')
  const [tv, setTv] = useState(null)
  const [tnet, setTnet] = useState('giwa')
  const [l2k, setL2k] = useState('giwa')
  const [dir, setDir] = useState('in')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [wds, setWds] = useState(() => load('wd', []))
  const [wst, setWst] = useState({})
  const [addr, setAddr] = useState('')
  const [lnet, setLnet] = useState('giwa')
  const [laddr, setLaddr] = useState('')
  const [lres, setLres] = useState(null)

  const net = NETS[l2k]
  useEffect(() => { document.title = APP_NAME }, [])
  async function run(label, fn) {
    setBusy(true); setMsg({ t: 'info', m: label })
    try { const r = await fn(); setMsg(r ? { t: 'ok', m: r } : null) } catch (e) { setMsg({ t: 'err', m: e?.shortMessage || e?.message || 'Something went wrong.' }) }
    setBusy(false)
  }

  const refresh = useCallback(async (a = account) => {
    if (!a) return
    const [s, g, r] = await Promise.all([l1.getBalance({ address: a }), pg.getBalance({ address: a }), pr.getBalance({ address: a }).catch(() => null)])
    setBal({ sepolia: s, giwa: g, robinhood: r })
  }, [account])

  useEffect(() => {
    const e = window.ethereum
    if (!e) return
    e.request({ method: 'eth_accounts' }).then(([a]) => a && setAccount(a)).catch(() => {})
    const h = ([a]) => setAccount(a || null)
    e.on?.('accountsChanged', h)
    return () => e.removeListener?.('accountsChanged', h)
  }, [])
  useEffect(() => { if (account) refresh().catch(() => {}) }, [account, refresh])

  const checkAll = useCallback(async () => {
    const s = {}
    for (const w of wds) if (w.n === 'giwa') { try { s[w.h] = await wStatus(w.h) } catch { s[w.h] = 'pending' } }
    setWst(s)
  }, [wds])
  useEffect(() => { if (tab === 'bridge') checkAll() }, [tab, checkAll])

  async function connect() {
    if (!window.ethereum) return alert('No wallet found. Install MetaMask or Rabby.')
    const [a] = await window.ethereum.request({ method: 'eth_requestAccounts' })
    setAccount(a)
  }

  const bridge = () => run(dir === 'in' ? 'Confirm the deposit in your wallet…' : 'Confirm the withdrawal in your wallet…', async () => {
    const value = parseEther(amount)
    let hash
    if (dir === 'in') {
      await ensureChain(sepolia)
      if (l2k === 'giwa') {
        const args = await pg.buildDepositTransaction({ mint: value, to: account })
        hash = await wL1(account).depositTransaction({ ...args, targetChain: giwa })
      } else {
        hash = await wL1(account).writeContract({ address: RH_INBOX, abi: INBOX_ABI, functionName: 'depositEth', value })
      }
      await l1.waitForTransactionReceipt({ hash }); refresh()
      return `Deposit sent. Your ETH shows up on ${net.name} in a few minutes.\n${hash}`
    }
    await ensureChain(net.chain)
    if (l2k === 'giwa') {
      const args = await pg.buildInitiateWithdrawal({ to: account, value })
      hash = await wL2(account).initiateWithdrawal(args)
    } else {
      hash = await wal(rh, account).writeContract({ address: ARBSYS, abi: ARBSYS_ABI, functionName: 'withdrawEth', args: [account], value })
    }
    await net.pub.waitForTransactionReceipt({ hash })
    const next = [{ h: hash, n: l2k }, ...wds]; setWds(next); save('wd', next); refresh()
    return `Withdrawal started. It appears under “Your withdrawals” once the waiting period is under way.\n${hash}`
  })

  const prove = (hash) => run('Preparing proof…', async () => {
    const receipt = await pg.getTransactionReceipt({ hash })
    const output = await l1.waitToProve({ receipt, targetChain: giwa })
    const args = await pg.buildProveWithdrawal(output)
    await ensureChain(sepolia)
    const h = await wL1(account).proveWithdrawal({ ...args, targetChain: giwa })
    await l1.waitForTransactionReceipt({ hash: h })
    checkAll(); return `Proof sent.\n${h}`
  })

  const finalize = (hash) => run('Confirm the final step in your wallet…', async () => {
    const receipt = await pg.getTransactionReceipt({ hash })
    const [withdrawal] = getWithdrawals(receipt)
    await ensureChain(sepolia)
    const h = await wL1(account).finalizeWithdrawal({ targetChain: giwa, withdrawal })
    await l1.waitForTransactionReceipt({ hash: h })
    refresh(); checkAll(); return `ETH released on Ethereum Sepolia.\n${h}`
  })

  const loadTokens = (a = taddr || account, tn = tnet) => run('Looking up tokens…', async () => {
    if (!a) return null
    if (!isAddress(a)) throw new Error('Enter a valid 0x address.')
    const [eth, list] = await Promise.all([NETS[tn].pub.getBalance({ address: a }), discover(tn, a)])
    setTv({ a, eth, list: list.filter((t) => t.balance > 0n) })
    return null
  })
  useEffect(() => { if (tab === 'tokens' && !taddr && account) loadTokens(account, tnet) }, [tab, tnet, account]) // eslint-disable-line react-hooks/exhaustive-deps

  const addToken = () => run('Reading token…', async () => {
    if (!isAddress(addr)) throw new Error('That is not a valid contract address.')
    const owner = tv?.a || taddr || account
    const t = await readToken(tnet, addr, owner)
    save(`custom_${tnet}`, [...new Set([...load(`custom_${tnet}`, []), addr])])
    setAddr(''); await loadTokens(owner, tnet)
    return `Added ${t.symbol}.`
  })

  const lookup = () => run('Looking up…', async () => {
    if (!isAddress(laddr)) throw new Error('Enter a valid 0x address.')
    const n = NETS[lnet], p = n.pub
    const [b, count, code] = await Promise.all([p.getBalance({ address: laddr }), p.getTransactionCount({ address: laddr }), p.getCode({ address: laddr })])
    const isC = !!code && code !== '0x'
    let toks = [], txs = []
    if (n.bs) {
      toks = (await discover(lnet, laddr, false)).filter((t) => t.balance > 0n)
      try { txs = ((await (await fetch(`${n.exp}/api/v2/addresses/${laddr}/transactions`)).json()).items || []).slice(0, 8) } catch { /* yoksay */ }
    }
    setLres({ n, a: laddr, b, count, isC, size: isC ? (code.length - 2) / 2 : 0, toks, txs })
    return null
  })

  const Msg = () => msg && <div className={`msg ${msg.t === 'ok' ? 'ok' : msg.t === 'err' ? 'err' : ''}`}>{msg.m}</div>
  const NetSelect = ({ id, value, onChange, keys }) => (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{keys.map((k) => <option key={k} value={k}>{NETS[k].name}</option>)}</select>
  )
  const go = (t) => { setTab(t); setMsg(null) }
  const from = dir === 'in' ? { n: NETS.sepolia.name, b: bal.sepolia } : { n: net.name, b: bal[l2k] }
  const to = dir === 'in' ? { n: net.name, b: bal[l2k] } : { n: NETS.sepolia.name, b: bal.sepolia }

  return (
    <>
      <style>{css}</style>
      <div className="roof" />
      <header className="top">
        <div className="brand">{APP_NAME}</div>
        <div className="right">
          <a href="https://docs.giwa.io/get-started/faucets" target="_blank" rel="noreferrer">GIWA faucet</a>
          <a href="https://faucet.testnet.chain.robinhood.com" target="_blank" rel="noreferrer">Robinhood faucet</a>
          {account ? <button className="wal on">{short(account)}</button> : <button className="wal" onClick={connect}>Connect wallet</button>}
        </div>
      </header>

      <div className="body">
        <nav className="nav">
          <button className={tab === 'bridge' ? 'on' : ''} onClick={() => go('bridge')}>Bridge</button>
          <button className={tab === 'tokens' ? 'on' : ''} onClick={() => go('tokens')}>My tokens</button>
          <button className={tab === 'lookup' ? 'on' : ''} onClick={() => go('lookup')}>Address lookup</button>
          <small>Testnets only. Testnet ETH has no value.</small>
        </nav>

        <main className="panel">
          {tab === 'bridge' && (<>
            <h2>Bridge ETH</h2>
            <p className="sub">Move ETH between Ethereum Sepolia and a layer 2, using that network’s own bridge.</p>
            <label htmlFor="l2">Layer 2</label>
            <NetSelect id="l2" value={l2k} onChange={setL2k} keys={L2K} />
            <div className="route" style={{ marginTop: 14 }}>
              <div><b>{from.n}</b><span>{account ? `${fmt(from.b)} ETH` : '–'}</span></div>
              <button className="flip" aria-label="Switch direction" onClick={() => setDir(dir === 'in' ? 'out' : 'in')}>⇄</button>
              <div><b>{to.n}</b><span>{account ? `${fmt(to.b)} ETH` : '–'}</span></div>
            </div>
            <label htmlFor="amt">Amount (ETH)</label>
            <input id="amt" type="number" min="0" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <button className="btn" disabled={!account || !Number(amount) || busy} onClick={bridge}>
              {!account ? 'Connect your wallet first' : dir === 'in' ? `Deposit to ${net.name}` : 'Withdraw to Ethereum Sepolia'}
            </button>
            <p className="sub" style={{ marginTop: 12 }}>
              {dir === 'in' ? 'Arrives in a few minutes. You need Sepolia ETH for gas.' : 'Withdrawals wait out a challenge period, often days. You need ETH on both networks for gas.'}
            </p>
            <Msg />
            {wds.length > 0 && (<>
              <h3>Your withdrawals</h3>
              {wds.map((w) => (
                <div className="row" key={w.h}>
                  <div>
                    <a href={`${NETS[w.n].exp}/tx/${w.h}`} target="_blank" rel="noreferrer">{short(w.h)}</a> <span>{NETS[w.n].name}</span><br />
                    {w.n === 'giwa' ? <span>{WS[wst[w.h]] || 'Checking…'}</span> : <span>Claim on Ethereum after the waiting period</span>}
                  </div>
                  {w.n === 'giwa' && wst[w.h] === 'ready-to-prove' && <button className="btn sm" disabled={busy} onClick={() => prove(w.h)}>Prove</button>}
                  {w.n === 'giwa' && wst[w.h] === 'ready-to-finalize' && <button className="btn sm" disabled={busy} onClick={() => finalize(w.h)}>Finalize</button>}
                  {w.n === 'robinhood' && <a href={CLAIM_URL} target="_blank" rel="noreferrer">Claim</a>}
                </div>
              ))}
              <button className="btn sm alt" style={{ marginTop: 12 }} onClick={checkAll}>Refresh status</button>
            </>)}
          </>)}

          {tab === 'tokens' && (<>
            <h2>My tokens</h2>
            <p className="sub">Every token the explorer finds on an address, including ones a wallet doesn’t show. Uses your wallet by default, or paste any address.</p>
            <label htmlFor="tn">Network</label>
            <NetSelect id="tn" value={tnet} onChange={(v) => { setTnet(v); setTv(null); if (taddr) loadTokens(taddr, v) }} keys={L2K} />
            <label htmlFor="ta">Wallet address</label>
            <input id="ta" placeholder={account ? 'Your connected wallet, or paste another 0x…' : '0x…'} value={taddr} onChange={(e) => setTaddr(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && !busy && loadTokens()} />
            <button className="btn" disabled={busy || (!taddr && !account)} onClick={() => loadTokens()}>
              {taddr ? 'Look up tokens' : account ? 'Refresh my tokens' : 'Paste an address or connect your wallet'}
            </button>
            {taddr && account && <button className="btn sm alt" style={{ marginTop: 10 }} onClick={() => { setTaddr(''); loadTokens(account, tnet) }}>Use my wallet</button>}
            <Msg />
            {tv && (<div style={{ marginTop: 18 }}>
              <div className="row"><span>{short(tv.a)}</span><b>{fmt(tv.eth)} ETH</b></div>
              {tv.list.map((t) => (
                <div className="row" key={t.address}>
                  <div><b style={{ textAlign: 'left' }}>{t.symbol}</b><br /><a href={`${NETS[tnet].exp}/token/${t.address}`} target="_blank" rel="noreferrer">{short(t.address)}</a></div>
                  <b>{fmt(t.balance, t.decimals)}</b>
                </div>
              ))}
              {tv.list.length === 0 && <p className="sub" style={{ marginTop: 14 }}>No tokens found on this address yet. If you know a token’s contract, add it below.</p>}
              <h3>Add a token by address</h3>
              <input aria-label="Token contract address" placeholder="0x…" value={addr} onChange={(e) => setAddr(e.target.value.trim())} />
              <button className="btn" disabled={!addr || busy} onClick={addToken}>Add token</button>
            </div>)}
          </>)}

          {tab === 'lookup' && (<>
            <h2>Address lookup</h2>
            <p className="sub">Check any wallet or contract: balance, activity and tokens.</p>
            <label htmlFor="ln">Network</label>
            <NetSelect id="ln" value={lnet} onChange={(v) => { setLnet(v); setLres(null) }} keys={Object.keys(NETS)} />
            <label htmlFor="la">Address</label>
            <input id="la" placeholder="0x…" value={laddr} onChange={(e) => setLaddr(e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && laddr && !busy && lookup()} />
            <button className="btn" disabled={!laddr || busy} onClick={lookup}>Look up</button>
            <Msg />
            {lres && (<div style={{ marginTop: 18 }}>
              <div className="row"><span>Network</span><b>{lres.n.name}</b></div>
              <div className="row"><span>Type</span><b>{lres.isC ? `Contract (${lres.size} bytes)` : 'Wallet'}</b></div>
              <div className="row"><span>{lres.n.sym || 'ETH'}</span><b>{fmt(lres.b)}</b></div>
              <div className="row"><span>Transactions sent</span><b>{lres.count}</b></div>
              {lres.toks.map((t) => <div className="row" key={t.address}><span>{t.symbol}</span><b>{fmt(t.balance, t.decimals)}</b></div>)}
              <p style={{ margin: '14px 0 0' }}><a href={`${lres.n.exp}/address/${lres.a}`} target="_blank" rel="noreferrer">Open in explorer</a></p>
              {lres.txs.length > 0 && (<>
                <h3>Recent transactions</h3>
                {lres.txs.map((x) => (
                  <div className="row" key={x.hash}>
                    <div><a href={`${lres.n.exp}/tx/${x.hash}`} target="_blank" rel="noreferrer">{short(x.hash)}</a><br /><span>{x.method || 'transfer'}{x.timestamp ? `, ${new Date(x.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</span></div>
                    <b style={{ color: x.status === 'error' ? 'var(--bad)' : 'inherit' }}>{x.status === 'error' ? 'Failed' : 'OK'}</b>
                  </div>
                ))}
              </>)}
            </div>)}
          </>)}
        </main>
      </div>
    </>
  )
}
