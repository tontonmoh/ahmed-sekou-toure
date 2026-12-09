// Bouton EN / FR : traduction de la page en anglais par Google Traduction (le site reste écrit en français).
(function(){
  var en=/googtrans=\/fr\/en/.test(document.cookie);
  function cookie(v){
    var h=location.hostname, fin=v?"":";expires=Thu, 01 Jan 1970 00:00:00 GMT", val=v||"";
    document.cookie="googtrans="+val+";path=/"+fin;
    document.cookie="googtrans="+val+";path=/;domain="+h+fin;
    document.cookie="googtrans="+val+";path=/;domain=."+h.replace(/^www\./,"")+fin;
  }
  var ul=document.querySelector(".menu ul");
  if(ul){
    var li=document.createElement("li"), b=document.createElement("button");
    b.type="button"; b.className="langue notranslate"; b.setAttribute("translate","no");
    b.textContent=en?"FR":"EN"; b.title=en?"Lire en français":"Read in English";
    b.setAttribute("aria-label",b.title);
    b.onclick=function(){cookie(en?null:"/fr/en");location.reload()};
    li.appendChild(b); ul.appendChild(li);
  }
  if(en){
    var d=document.createElement("div"); d.id="google_translate_element"; d.style.display="none"; document.body.appendChild(d);
    window.gtInit=function(){new google.translate.TranslateElement({pageLanguage:"fr",includedLanguages:"en",autoDisplay:false},"google_translate_element")};
    var s=document.createElement("script"); s.src="https://translate.google.com/translate_a/element.js?cb=gtInit"; document.body.appendChild(s);
  }
})();
