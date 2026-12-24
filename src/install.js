// Chrome offers one prompt at a time. Only the guardian's tap can use it.
function initInstall() {
  const button = $("btnInstallApp"), help = $("installHelp"), status = $("installStatus");
  const standalone = matchMedia("(display-mode: standalone)");
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  let offer = null, installed = false;

  function showHelp(visible) {
    help.hidden = !visible;
    button.setAttribute("aria-expanded", String(visible));
  }
  function markInstalled() {
    installed = true;
    offer = null;
    button.disabled = true;
    showHelp(false);
    $("installLabel").textContent = "앱 설치 완료";
    $("installIntro").textContent = "홈 화면에서 도란도란 전화를 열 수 있어요";
    status.textContent = "";
  }
  function checkDisplay() {
    if (standalone.matches || navigator.standalone) markInstalled();
  }
  checkDisplay();
  standalone.addEventListener?.("change", checkDisplay);
  window.addEventListener("pageshow", checkDisplay);
  window.addEventListener("appinstalled", markInstalled);
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    if (installed) return;
    offer = event;
    status.textContent = help.hidden ? "" : "설치할 준비가 됐어요. 위의 ‘앱 다운로드하기’를 다시 눌러 주세요.";
  });

  $("installSteps").textContent = ios
    ? "Safari에서 공유 버튼을 누르고 ‘홈 화면에 추가’를 골라요. ‘웹 앱으로 열기’를 켜고 ‘추가’를 누르세요."
    : android
      ? "크롬 오른쪽 위 ⋮ 에서 ‘홈 화면에 추가’ 또는 ‘설치 및 바로가기 만들기’를 고르고 ‘설치’를 누르세요."
      : "크롬이나 Edge의 주소창에서 설치 아이콘을 누르거나 브라우저 메뉴에서 ‘앱 설치’를 선택하세요.";
  $("installBrowser").textContent = "카톡이나 ChatGPT에서 열었다면 아래 주소를 복사해 " +
    (ios ? "Safari" : "크롬") + " 주소창에 붙여 넣어 주세요.";

  button.addEventListener("click", async () => {
    if (installed || button.disabled) return;
    status.textContent = "";
    if (!offer) { showHelp(help.hidden); return; }
    const current = offer;
    offer = null;
    button.disabled = true;
    showHelp(false);
    try {
      const result = await current.prompt();
      const choice = result || await current.userChoice;
      if (!installed) status.textContent = choice?.outcome === "accepted"
        ? "설치를 요청했어요. 잠시 후 홈 화면을 확인해 주세요."
        : "설치를 취소했어요. 다시 누르면 설치 방법을 볼 수 있어요.";
    } catch {
      if (!installed) showHelp(true);
    } finally {
      button.disabled = installed;
    }
  });
  $("copyAppUrl").addEventListener("click", async () => {
    // Only copy the public app address, never query parameters or form data.
    const address = $("appUrl");
    try {
      await navigator.clipboard.writeText(address.value);
      status.textContent = "주소를 복사했어요. " + (ios ? "Safari" : "크롬") + "에서 열어 주세요.";
    } catch {
      address.focus();
      address.select();
      address.setSelectionRange(0, address.value.length);
      status.textContent = "주소를 길게 눌러 ‘복사’를 선택하세요.";
    }
  });

  if (location.protocol === "https:") {
    // Some embedded browsers block even reading navigator.serviceWorker.
    try { navigator.serviceWorker?.register("./sw.js").catch(() => {}); } catch {}
  }
}
