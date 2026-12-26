(() => {
  'use strict';
  const currency = new Intl.NumberFormat('uk-UA', {style: 'currency', currency: 'UAH'});
  function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    node.className = className;
    return node;
  }
  window.MedarCustomerProfile = {
    render(header, heading, customer, channel) {
      const avatar = element('span', customer.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase(), 'mc-profile-avatar');
      avatar.setAttribute('aria-hidden', 'true');
      const identity = element('div', '', 'mc-identity');
      const copy = element('button', customer.phone + ' · копіювати', 'mc-copy-phone');
      copy.type = 'button';
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(customer.phone);
          copy.textContent = customer.phone + ' · скопійовано';
        } catch {
          copy.textContent = customer.phone + ' · скопіюйте вручну';
        }
      };
      identity.append(heading, element('span', channel, 'mc-channel'), copy);
      const metrics = element('div', '', 'mc-profile-metrics');
      header.prepend(avatar, identity, metrics);
      function metric(label, value) {
        const box = element('div', '', 'mc-profile-stat');
        box.append(element('small', label, ''), element('strong', value, ''));
        metrics.append(box);
      }
      metric('Замовлень', String(customer.orderCount));
      return totalMinor => {
        metrics.replaceChildren(metrics.firstElementChild);
        metric('Усього', currency.format(totalMinor / 100));
        metric('Сер. чек', currency.format(customer.orderCount ? totalMinor / 100 / customer.orderCount : 0));
      };
    }
  };
})();
