// R48：登录 / 注册页上什么都不装（不加按钮、样式、面板），登录进去以后再装。网站在登录页看不到任何翻译插件的痕迹
    function btSignInPage() {
        if (document.readyState === 'loading' || /^\/(?:accounts\/(?:login|emailsignup|signup|password)|login|signup|register|checkpoint|recover|reg\/)/i.test(location.pathname) ||
            btSite.signedOut?.()) return true;
        const passwords = [...document.querySelectorAll('input[type="password"]')];
        if (!passwords.length) return false;
        // 站内跳转后旧登录表单可能只被隐藏。须有独立可发送的聊天区，不能凭密码框不可见认定已登录。
        if (passwords.some(field => !field.form?.hidden || field.getClientRects().length)) return true;
        return !composerAdapter.editors().some(el => !passwords.some(field => field.form === el.form || field.form.contains(el)) &&
            (composerAdapter.buttonFor(el) || composerAdapter.isEnterOnly(el)));
    }
    function btWhenSignedIn(fn) { const go = () => (!document.body || btSignInPage()) ? setTimeout(go, 1500) : fn(); go(); }
