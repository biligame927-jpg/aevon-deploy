(function () {
  "use strict";

  var BSC_CHAIN_ID = 56n;
  var BSC_CHAIN_HEX = "0x38";
  var MARKETING_WALLET = "0xD5aF846E477bE378d158f89E4716b5d1f08F65Dd";
  var ART = window.AEVON_ARTIFACT;

  var $ = function (id) { return document.getElementById(id); };
  var btnConnect = $("btnConnect"), btnSwitch = $("btnSwitch"), btnDeploy = $("btnDeploy");
  var walletStatus = $("walletStatus"), deployStatus = $("deployStatus");

  var provider = null;
  var account = null;
  var chainOk = false;
  var busy = false;
  var deployed = false;
  var integrityOk = false;
  var submittedHash = null; // set once a deploy tx was sent; prevents accidental double deploys

  function setStatus(el, text, cls) {
    el.textContent = text || "";
    el.className = "status" + (cls ? " " + cls : "");
  }

  function detectInjected() {
    var w = window;
    if (w.ethereum) {
      if (Array.isArray(w.ethereum.providers) && w.ethereum.providers.length) {
        var list = w.ethereum.providers;
        return list.find(function (p) { return p.isMetaMask; }) ||
               list.find(function (p) { return p.isOkxWallet || p.isTokenPocket; }) || list[0];
      }
      return w.ethereum;
    }
    if (w.okxwallet) return w.okxwallet;
    if (w.tokenpocket && w.tokenpocket.ethereum) return w.tokenpocket.ethereum;
    return null;
  }

  function isReject(e) {
    return !!e && (e.code === 4001 || e.code === "ACTION_REJECTED" ||
      (e.info && e.info.error && e.info.error.code === 4001));
  }

  function errMsg(e) {
    if (!e) return "未知错误";
    if (isReject(e)) return "你在钱包里取消了操作";
    var m = e.shortMessage || e.reason || e.message || String(e);
    if (/insufficient funds/i.test(m)) return "部署钱包的 BNB 不足，无法支付手续费";
    return m;
  }

  // ---- integrity check ----
  async function sha256Hex(str) {
    var buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  function expectedTail() {
    return "0".repeat(24) + MARKETING_WALLET.slice(2).toLowerCase();
  }

  function dataIsValid(data) {
    var d = String(data || "").toLowerCase();
    var bc = ART.bytecode.toLowerCase();
    return d.indexOf(bc) === 0 && d.slice(bc.length) === expectedTail();
  }

  async function checkIntegrity() {
    try {
      if (!window.ethers) throw new Error("组件未加载");
      if (!ART || !ART.bytecode || !ART.abi) throw new Error("合约数据缺失");
      if (!window.crypto || !crypto.subtle) throw new Error("请通过 https 打开本页");
      var hash = await sha256Hex(ART.bytecode);
      if (hash !== ART.bytecodeSha256) throw new Error("字节码不一致");
      var ctor = ART.abi.filter(function (x) { return x.type === "constructor"; })[0];
      if (!ctor || ctor.inputs.length !== 1 || ctor.inputs[0].type !== "address") throw new Error("构造参数不符");
      var tx = await new ethers.ContractFactory(ART.abi, ART.bytecode).getDeployTransaction(MARKETING_WALLET);
      if (!dataIsValid(tx.data)) throw new Error("部署数据编码不符");
      if ($("pMarketing").textContent.trim() !== MARKETING_WALLET) throw new Error("页面显示的营销钱包不一致");
      integrityOk = true;
      setStatus($("integrity"), "已通过：页面内合约代码与编译结果一致，营销钱包参数正确。", "ok");
    } catch (e) {
      integrityOk = false;
      setStatus($("integrity"), "未通过：" + (e && e.message ? e.message : e) + "。请不要部署。", "bad");
      setStatus(deployStatus, "合约代码校验未通过，已禁止部署。", "bad");
    }
    refresh();
  }

  function refresh() {
    btnDeploy.disabled = !(provider && account && chainOk && integrityOk && !busy && !deployed && !submittedHash);
    btnConnect.textContent = account ? "已连接钱包" : "连接钱包";
  }

  async function readChain() {
    var inj = detectInjected();
    var hex = await inj.request({ method: "eth_chainId" });
    return BigInt(hex);
  }

  async function updateWalletState() {
    if (!account) { chainOk = false; btnSwitch.hidden = true; refresh(); return; }
    var cid = null;
    try { cid = await readChain(); } catch (e) { cid = null; }
    chainOk = cid === BSC_CHAIN_ID;
    if (chainOk) {
      btnSwitch.hidden = true;
      setStatus(walletStatus, "已连接 " + account + "\n当前网络：BSC 主网", "ok");
    } else {
      btnSwitch.hidden = false;
      setStatus(walletStatus, "已连接 " + account + "\n当前网络不是 BSC 主网，请先切换到 BSC，切换前不能部署。", "warn");
    }
    refresh();
  }

  async function connect() {
    var inj = detectInjected();
    if (!inj) {
      setStatus(walletStatus, "没有检测到钱包。请在 MetaMask、OKX 或 TokenPocket 的内置浏览器（DApp 浏览器）中打开本页，或在电脑浏览器安装钱包插件后再试。", "warn");
      return;
    }
    try {
      var accounts = await inj.request({ method: "eth_requestAccounts" });
      if (!accounts || !accounts.length) throw new Error("钱包没有返回地址");
      account = ethers.getAddress(accounts[0]);
      provider = new ethers.BrowserProvider(inj, "any");
      await updateWalletState();
      if (!chainOk) await switchChain();
    } catch (e) {
      if (isReject(e)) setStatus(walletStatus, "已取消连接钱包。", "warn");
      else setStatus(walletStatus, "连接失败：" + errMsg(e), "bad");
    }
  }

  async function switchChain() {
    var inj = detectInjected();
    if (!inj) return;
    try {
      await inj.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BSC_CHAIN_HEX }] });
    } catch (e) {
      var code = e && (e.code || (e.data && e.data.originalError && e.data.originalError.code));
      if (code === 4902) {
        try {
          await inj.request({
            method: "wallet_addEthereumChain",
            params: [{
              chainId: BSC_CHAIN_HEX,
              chainName: "BNB Smart Chain",
              nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
              rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
              blockExplorerUrls: ["https://bscscan.com"]
            }]
          });
        } catch (e2) { /* fall through to state refresh */ }
      }
    }
    provider = new ethers.BrowserProvider(inj, "any");
    await updateWalletState();
  }

  function link(href, text) {
    var a = document.createElement("a");
    a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = text;
    return a;
  }

  function showResult(addr, hash) {
    $("rAddr").textContent = addr;
    $("rTx").textContent = "";
    $("rTx").appendChild(link("https://bscscan.com/tx/" + hash, hash));
    $("rLink").textContent = "";
    $("rLink").appendChild(link("https://bscscan.com/address/" + addr, "在 BscScan 查看合约"));
    $("result").hidden = false;
  }

  async function deploy() {
    if (busy || deployed || submittedHash) return;
    if (!provider || !account) { setStatus(deployStatus, "请先连接钱包。", "warn"); return; }
    if (!integrityOk) { setStatus(deployStatus, "合约代码校验未通过，已禁止部署。", "bad"); return; }

    var cid;
    try { cid = await readChain(); } catch (e) { cid = null; }
    if (cid !== BSC_CHAIN_ID) {
      chainOk = false; refresh();
      btnSwitch.hidden = false;
      setStatus(deployStatus, "当前网络不是 BSC 主网，已阻止部署。请先切换到 BSC。", "warn");
      return;
    }

    busy = true; refresh();
    try {
      setStatus(deployStatus, "正在准备部署…");
      var net = await provider.getNetwork();
      if (net.chainId !== BSC_CHAIN_ID) throw new Error("当前网络不是 BSC 主网，已阻止部署");
      var signer = await provider.getSigner(account);
      if ((await signer.getAddress()) !== account) throw new Error("钱包账户已变化，请重新连接");

      var deployTx = await new ethers.ContractFactory(ART.abi, ART.bytecode, signer).getDeployTransaction(MARKETING_WALLET);
      if (!dataIsValid(deployTx.data)) throw new Error("部署数据校验失败，已阻止部署");

      if ((await provider.getBalance(account)) === 0n) throw new Error("部署钱包的 BNB 余额为 0，无法支付手续费");

      setStatus(deployStatus, "请在钱包中确认部署…");
      var sent = await signer.sendTransaction({ data: deployTx.data });
      submittedHash = sent.hash;
      setStatus(deployStatus, "交易已提交，等待链上确认…\n交易哈希：" + sent.hash);

      var receipt = await sent.wait(1);
      if (!receipt || receipt.status !== 1 || !receipt.contractAddress) {
        setStatus(deployStatus, "部署交易执行失败，请在 BscScan 查看：https://bscscan.com/tx/" + sent.hash, "bad");
        return;
      }
      deployed = true;
      var addr = ethers.getAddress(receipt.contractAddress);
      showResult(addr, sent.hash);
      setStatus(deployStatus, "部署成功。10 亿 AEVON 已进入部署钱包 " + account + "。", "ok");
    } catch (e) {
      if (submittedHash) {
        setStatus(deployStatus, "交易已提交，但暂时无法确认结果。请勿重复部署，先在 BscScan 查看：https://bscscan.com/tx/" + submittedHash, "warn");
      } else if (isReject(e)) {
        setStatus(deployStatus, "你在钱包里取消了部署，没有发出任何交易。", "warn");
      } else {
        setStatus(deployStatus, "部署未完成：" + errMsg(e), "bad");
      }
    } finally {
      busy = false; refresh();
    }
  }

  btnConnect.addEventListener("click", connect);
  btnSwitch.addEventListener("click", switchChain);
  btnDeploy.addEventListener("click", deploy);

  var inj0 = detectInjected();
  if (inj0 && inj0.on) {
    inj0.on("accountsChanged", function (accs) {
      account = accs && accs.length ? ethers.getAddress(accs[0]) : null;
      if (!account) { provider = null; setStatus(walletStatus, "钱包已断开连接。"); }
      else if (!provider) provider = new ethers.BrowserProvider(inj0, "any");
      updateWalletState();
    });
    inj0.on("chainChanged", function () { if (account) updateWalletState(); });
  }

  refresh();
  checkIntegrity();
})();
