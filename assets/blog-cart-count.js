(() => {
  function update(){
    let cart=[];
    try{cart=JSON.parse(localStorage.getItem('medar_platform_state_v5'))?.cart||[];}catch{}
    const count=Array.isArray(cart)?cart.reduce((n,item)=>n+(Number.isInteger(item?.qty)&&item.qty>0?item.qty:0),0):0;
    document.querySelectorAll('[data-blog-cart-count]').forEach(el=>{el.textContent=String(count)});
  }
  update();window.addEventListener('storage',update);window.addEventListener('pageshow',update);
})();
