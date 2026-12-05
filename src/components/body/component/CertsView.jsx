"use client";
import {useRef, useState} from "react";

const certs = [
	"master_ai_iit_patna.jpg",
	"cert1.png",
	"cert2.png",
	"cert3.png",
	"cert4.jpg",
	"cert5.jpg",
	"cert6.jpg",
	"cert7.jpg",
	"cert8.jpg",
	"cert9.jpg",
	"cert10.jpg",
	"cert11.jpg"
];

const CertsModal = ({dialogRef, trackRef}) => {
	const [current, setCurrent] = useState(0);
	const total = certs.length;

	const goTo = (i) => {
		const track = trackRef.current;
		if (!track) return;
		const next = (i + total) % total;
		track.scrollTo({left: next * track.clientWidth, behavior: "smooth"});
		setCurrent(next);
	};

	const handleScroll = (e) => {
		const {scrollLeft, clientWidth} = e.currentTarget;
		if (clientWidth) setCurrent(Math.round(scrollLeft / clientWidth));
	};

	const handleKeyDown = (e) => {
		if (e.key === "ArrowRight") {
			e.preventDefault();
			goTo(current + 1);
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			goTo(current - 1);
		}
	};

	// A click on the dialog element itself (not its content) is a click on the backdrop.
	const handleBackdropClick = (e) => {
		if (e.target === e.currentTarget) e.currentTarget.close();
	};

	return <dialog
		ref={dialogRef}
		className="dp-cert-modal"
		aria-label="All certificates"
		onKeyDown={handleKeyDown}
		onClick={handleBackdropClick}
		onClose={() => setCurrent(0)}
	>
		<div className="dp-cert-modal__panel">
			<div className="dp-cert-modal__head">
				<h3 className="dp-cert-modal__title">Certificates</h3>
				<span className="dp-cert-modal__count" aria-live="polite">{current + 1} / {total}</span>
				<button
					type="button"
					className="dp-cert-modal__icon"
					aria-label="Close"
					onClick={() => dialogRef.current?.close()}
				>✕</button>
			</div>

			<div className="dp-cert-modal__stage">
				<button
					type="button"
					className="dp-cert-modal__icon dp-cert-modal__nav dp-cert-modal__nav--prev"
					aria-label="Previous certificate"
					onClick={() => goTo(current - 1)}
				>‹</button>
				<ul ref={trackRef} className="dp-cert-modal__track" onScroll={handleScroll}>
					{certs.map((cert, index) => (
						<li key={cert} className="dp-cert-modal__slide" aria-label={`Certificate ${index + 1} of ${total}`}>
							<img src={`/images/${cert}`} alt={`Certificate ${index + 1}`} loading="lazy" decoding="async"/>
						</li>
					))}
				</ul>
				<button
					type="button"
					className="dp-cert-modal__icon dp-cert-modal__nav dp-cert-modal__nav--next"
					aria-label="Next certificate"
					onClick={() => goTo(current + 1)}
				>›</button>
			</div>

			<div className="dp-cert-modal__thumbs">
				{certs.map((cert, index) => (
					<button
						key={cert}
						type="button"
						className="dp-cert-modal__thumb"
						aria-label={`Show certificate ${index + 1}`}
						aria-current={index === current ? "true" : undefined}
						onClick={() => goTo(index)}
					>
						<img src={`/images/${cert}`} alt="" loading="lazy" decoding="async"/>
					</button>
				))}
			</div>
		</div>
	</dialog>;
};

const CertsView = () => {
	const dialogRef = useRef(null);
	const trackRef = useRef(null);

	const openAt = (index) => {
		dialogRef.current?.showModal();
		const track = trackRef.current;
		if (track) track.scrollLeft = index * track.clientWidth;
	};

	// Plain click opens the carousel; modified/middle clicks keep the link's open-in-new-tab behaviour.
	const handleCertClick = (e, index) => {
		if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		e.preventDefault();
		openAt(index);
	};

	return <div className="col gap5 margin--y-20">
		<div className="dp-certs__head">
			<h2 className="dp-card__title">Certificates</h2>
			<button type="button" className="dp-certs__cta" onClick={() => openAt(0)}>
				View all ({certs.length})
			</button>
		</div>
		<div className="dp-certs">
			{certs.map((cert, index) => (
				<a
					key={cert}
					className="dp-cert"
					href={`/images/${cert}`}
					target="_blank"
					rel="noreferrer"
					aria-label={`View certificate ${index + 1}`}
					onClick={(e) => handleCertClick(e, index)}
				>
					<img src={`/images/${cert}`} alt={`Certificate ${index + 1}`} loading="lazy"/>
				</a>
			))}
		</div>
		<CertsModal dialogRef={dialogRef} trackRef={trackRef}/>
	</div>;
};

export default CertsView;
